import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getTrackerByType, ensureTracker } from "../shared/trackerUtils";
import {
  getScopedRows,
  getUserGroupIds,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";
import { listScopedTrackerItems } from "./scope";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export type { FinanceAccountData };

const FINANCE_TRACKER_TYPES = {
  account: "finance_account",
} as const;

const ACCOUNT_TYPES = ["bank", "cash", "virtual"] as const;
const ACCOUNT_TYPE_SET = new Set<string>(ACCOUNT_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

type FinanceAccountData = {
  name: string;
  type: (typeof ACCOUNT_TYPES)[number];
  currency: "EUR";
  initialBalance: number;
};



async function requireOwnedItem(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  itemId: Id<"trackerItems">,
  expectedType?: string,
): Promise<Doc<"trackerItems">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.deletedAt) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(item, userId, userGroupIds);
  if (expectedType && item.trackerType !== expectedType) {
    throw new Error("Tipo de elemento invalido");
  }
  return item;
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

export function readAccountData(item: Doc<"trackerItems">): FinanceAccountData {
  return item.attributes as FinanceAccountData;
}



export const createAccount = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual")),
    currency: v.literal("EUR"),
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

    const trackerId = await ensureTracker(ctx, userId, FINANCE_TRACKER_TYPES.account, "Finance Accounts", true, { currency: "EUR" });
    const tracker = await ctx.db.get(trackerId);
    if (!tracker) throw new Error("No se pudo obtener el tracker");
    const now = Date.now();
    const data: FinanceAccountData = {
      name: normalizeName(args.name),
      type: args.type,
      currency: "EUR",
      initialBalance: args.initialBalance,
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: trackerId,
      trackerType: FINANCE_TRACKER_TYPES.account,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateAccount = mutation({
  args: {
    accountId: v.id("trackerItems"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"))),
    initialBalance: v.optional(v.number()),
    archived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const account = await requireOwnedItem(ctx, userId, userGroupIds, args.accountId, FINANCE_TRACKER_TYPES.account);
    if (args.groupId !== undefined && args.groupId !== account.groupId) {
      throw new Error("No se permite mover cuentas entre scopes");
    }
    const current = readAccountData(account);

    const next: FinanceAccountData = {
      ...current,
      ...(args.name !== undefined ? { name: normalizeName(args.name) } : {}),
      ...(args.type !== undefined ? { type: args.type } : {}),
      ...(args.initialBalance !== undefined ? { initialBalance: args.initialBalance } : {}),
      currency: "EUR",
    };

    await ctx.db.patch(account._id, {
      name: next.name,
      status: args.archived ? "archived" : "active",
      archivedAt: args.archived ? Date.now() : undefined,
      attributes: next,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const listAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const accounts = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, {
      scope: args.scope,
      groupId: args.groupId,
    });

    return accounts
      .filter((item) => !item.deletedAt)
      .map((item) => ({
        id: item._id,
        groupId: item.groupId,
        archivedAt: item.archivedAt,
        ...readAccountData(item),
      }));
  },
});
