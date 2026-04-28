import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type FinanceScope = "personal" | "group" | "all";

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
