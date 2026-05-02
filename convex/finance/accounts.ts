import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getScopedRows,
  getUserGroupIds,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";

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

async function ensureTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });
  const created = await ctx.db.get(trackerId);
  if (!created) {
    throw new Error("No se pudo crear el tracker financiero");
  }

  await ctx.db.patch(trackerId, {
    lastEventAt: created.lastEventAt,
    archivedAt: created.archivedAt,
    config: { ...created.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error("No se pudo inicializar el tracker financiero");
  return patched;
}

async function getTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  return await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q: any) => q.eq("userId", userId).eq("type", type))
    .unique();
}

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

export async function listScopedTrackerItems(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  trackerType: string,
  scopeArgs: ScopeArgs,
): Promise<any[]> {
  const rows = await getScopedRows<any>(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_user_tracker_type", (q: any) => q.eq("userId", userId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS)
        .then((items: any[]) => items.filter((row: any) => !row.groupId)),
    (groupId: Id<"finance_groups">) =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_group_tracker_type", (q: any) => q.eq("groupId", groupId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return rows;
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

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.account, "Finance Accounts");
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
      trackerId: tracker._id,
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
    const userId = await getAuthUserId(ctx);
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
