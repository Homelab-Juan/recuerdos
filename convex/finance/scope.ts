import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

const MAX_SCOPED_QUERY_ROWS = 300;

export async function getUserGroupIds(
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<Id<"finance_groups">[]> {
  const [owned, membershipRows] = await Promise.all([
    ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_group_members")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const ids = new Set<Id<"finance_groups">>();
  for (const g of owned) ids.add(g._id);
  for (const row of membershipRows) ids.add(row.groupId);
  return Array.from(ids);
}

export type FinanceScope = "personal" | "group" | "all" | "shared";

export type ScopeArgs = {
  scope: FinanceScope;
  groupId?: Id<"finance_groups">;
};

export function normalizeScopeArgs(args: ScopeArgs): ScopeArgs {
  if (args.scope === "group" && !args.groupId) {
    throw new Error("groupId es obligatorio cuando scope=group");
  }
  if (args.scope !== "group" && args.groupId) {
    throw new Error("groupId solo se permite cuando scope=group");
  }
  return args;
}

export function isSharedScope(scope: FinanceScope): boolean {
  return scope === "shared";
}

export function matchesScope(groupId: Id<"finance_groups"> | undefined, scopeArgs: ScopeArgs): boolean {
  if (scopeArgs.scope === "personal") return !groupId;
  if (scopeArgs.scope === "group") return groupId === scopeArgs.groupId;
  return true;
}

export async function requireGroupMembership(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  groupId: Id<"finance_groups">,
  userGroupIds?: Id<"finance_groups">[],
): Promise<Doc<"finance_groups">> {
  const group = await ctx.db.get(groupId);
  if (!group) throw new Error("Grupo no encontrado");
  const allowed = userGroupIds ? userGroupIds.includes(groupId) : group.ownerId === userId;
  if (!allowed) throw new Error("Sin acceso al grupo");
  return group;
}

export async function getScopedRows<T>(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  personal: () => Promise<T[]>,
  group: (groupId: Id<"finance_groups">) => Promise<T[]>,
): Promise<T[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    return [];
  }

  if (normalizedScope.scope === "personal") {
    return await personal();
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    return await group(normalizedScope.groupId!);
  }

  const [personalRows, groupedRows] = await Promise.all([
    personal(),
    Promise.all(userGroupIds.map((groupId) => group(groupId))),
  ]);

  return [...personalRows, ...groupedRows.flat()];
}

export async function listScopedTrackerItems(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  trackerType: string,
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    return [];
  }

  if (normalizedScope.scope === "personal") {
    return await ctx.db
      .query("trackerItems")
      .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", trackerType as any))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    return await ctx.db
      .query("trackerItems")
      .withIndex("by_group_tracker_type", (q) => q.eq("groupId", normalizedScope.groupId!).eq("trackerType", trackerType as any))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  const [personalRows, groupedRows] = await Promise.all([
    ctx.db
      .query("trackerItems")
      .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", trackerType as any))
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("trackerItems")
          .withIndex("by_group_tracker_type", (q) => q.eq("groupId", groupId).eq("trackerType", trackerType as any))
          .take(MAX_SCOPED_QUERY_ROWS)
      )
    ),
  ]);

  return [...personalRows, ...groupedRows.flat()];
}
