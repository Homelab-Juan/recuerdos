import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export type FinanceAccountData = {
  name: string;
  type: "bank" | "cash" | "virtual" | "saving";
  currency: string;
  initialBalance: number;
  currentBalance: number;
};

const ACCOUNT_TYPES = ["bank", "cash", "virtual", "saving"] as const;
const ACCOUNT_TYPE_SET = new Set<string>(ACCOUNT_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

function dedupeById(rows: Doc<"finance_accounts">[]): Doc<"finance_accounts">[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireOwnedAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  accountId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  const account = await ctx.db.get(accountId);
  if (!account || account.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(account, userId, userGroupIds);
  return account;
}

export function readAccountData(item: Doc<"finance_accounts">): FinanceAccountData {
  return {
    name: item.name,
    type: item.type,
    currency: item.currency,
    initialBalance: item.initialBalance,
    currentBalance: item.currentBalance,
  };
}

export async function getFinanceAccounts(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_accounts">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => [snapshot.account]);
  }

  const [sharedSnapshots, ownedRows] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_accounts")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_accounts")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_accounts")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_accounts")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);

      return [...personalRows, ...groupedRows.flat()];
    })(),
  ]);

  const sharedAccounts = collectSharedDocs(sharedSnapshots, (snapshot) => [snapshot.account]);
  return dedupeById([...ownedRows, ...sharedAccounts]);
}

export const createAccount = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"), v.literal("saving")),
    currency: v.optional(v.string()),
    initialBalance: v.number(),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!ACCOUNT_TYPE_SET.has(args.type)) throw new Error("Tipo de cuenta invalido");

    const now = Date.now();
    const name = normalizeName(args.name);

    const id = await ctx.db.insert("finance_accounts", {
      userId,
      groupId: args.groupId,
      name,
      type: args.type,
      currency: args.currency?.trim() || "EUR",
      initialBalance: args.initialBalance,
      currentBalance: args.initialBalance,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"), v.literal("saving"))),
    currency: v.optional(v.string()),
    initialBalance: v.optional(v.number()),
    archived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const account = await requireOwnedAccount(ctx, userId, userGroupIds, args.accountId);
    if (args.groupId !== undefined && args.groupId !== account.groupId) {
      throw new Error("No se permite mover cuentas entre scopes");
    }
    const nextName = args.name !== undefined ? normalizeName(args.name) : account.name;
    const nextType = args.type ?? account.type;
    const nextCurrency = args.currency !== undefined ? args.currency.trim() || "EUR" : account.currency;
    const nextInitialBalance = args.initialBalance ?? account.initialBalance;

    await ctx.db.patch(account._id, {
      name: nextName,
      type: nextType,
      currency: nextCurrency,
      initialBalance: nextInitialBalance,
      currentBalance: nextInitialBalance,
      isDeleted: args.archived ?? false ? true : account.isDeleted,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const deleteAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const account = await requireOwnedAccount(ctx, userId, userGroupIds, args.accountId);

    const now = Date.now();

    await ctx.db.patch(account._id, {
      isDeleted: true,
      updatedAt: now,
    });

    const transactions = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_account_time", (q: any) => q.eq("userId", userId).eq("accountId", args.accountId))
      .collect();

    for (const tx of transactions) {
      if (!tx.deletedAt) {
        await ctx.db.patch(tx._id, { deletedAt: now, updatedAt: now });
      }
    }

    return { ok: true };
  },
});

export const listAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const accounts = await getFinanceAccounts(ctx, userId, userGroupIds, {
      scope: args.scope,
      groupId: args.groupId,
    });

    return accounts
      .map((item) => ({
        id: item._id,
        groupId: item.groupId,
        ...readAccountData(item),
      }));
  },
});
