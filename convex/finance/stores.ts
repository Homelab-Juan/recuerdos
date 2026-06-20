import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import {
  FINANCE_SHARE_DOMAIN_ID,
  FINANCE_SHARE_STORE_ENTITY_TYPE,
} from "./shareTraversal";
import { collectSharedDocs, loadSharedFinanceSnapshots, loadSharedStoreSnapshots } from "./sharedVisibility";
import { requireAccessibleStore } from "./transactionHelpers";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export type FinanceStoreData = {
  name: string;
};

const MAX_SCOPED_QUERY_ROWS = 300;

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireOwnedStore(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  storeId: Id<"finance_stores">,
): Promise<Doc<"finance_stores">> {
  const store = await ctx.db.get(storeId);
  if (!store || store.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(store, userId, userGroupIds);
  return store;
}

export function readStoreData(item: Doc<"finance_stores">): FinanceStoreData {
  return {
    name: item.name,
  };
}

/**
 * Returns stores the user can see, mirroring the share model used by
 * accounts and categories: owned rows + group rows + stores reachable
 * through any active bilateral grant. Mirrors `getFinanceCategories`.
 */
export async function getFinanceStores(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_stores">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  // Stores reachable via bilateral grants (account-root, category-root,
  // and direct store-root grants). The first two reach stores only
  // through transactions/budget rules; the third is the manual share
  // path. We dedupe by id below.
  const [financeSnapshots, storeSnapshots] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    loadSharedStoreSnapshots(ctx, userId, normalizedScope),
  ]);
  const sharedViaAccount = collectSharedDocs(financeSnapshots, (snapshot) => snapshot.stores);
  const sharedViaStore = storeSnapshots.map((snapshot) => snapshot.store);

  if (normalizedScope.scope === "personal") {
    const owned = await ctx.db
      .query("finance_stores")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
    return dedupeById([...owned, ...sharedViaAccount, ...sharedViaStore]);
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    const grouped = await ctx.db
      .query("finance_stores")
      .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
    return dedupeById([...grouped, ...sharedViaAccount, ...sharedViaStore]);
  }

  if (normalizedScope.scope === "shared") {
    return dedupeById([...sharedViaAccount, ...sharedViaStore]);
  }

  const [personalRows, groupedRows] = await Promise.all([
    ctx.db
      .query("finance_stores")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_stores")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  return dedupeById([
    ...personalRows,
    ...groupedRows.flat(),
    ...sharedViaAccount,
    ...sharedViaStore,
  ]);
}

function dedupeById<T extends { _id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const row of rows) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    result.push(row);
  }
  return result;
}

export const createStore = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }

    const now = Date.now();

    const id = await ctx.db.insert("finance_stores", {
      userId,
      groupId: args.groupId,
      name: normalizeName(args.name),
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateStore = mutation({
  args: {
    storeId: v.id("finance_stores"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const store = await requireOwnedStore(ctx, userId, userGroupIds, args.storeId);
    if (args.groupId !== undefined && args.groupId !== store.groupId) {
      throw new Error("No se permite mover tiendas entre scopes");
    }

    await ctx.db.patch(store._id, {
      name: args.name !== undefined ? normalizeName(args.name) : store.name,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const deleteStore = mutation({
  args: {
    storeId: v.id("finance_stores"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const store = await requireOwnedStore(ctx, userId, userGroupIds, args.storeId);

    await ctx.db.patch(store._id, {
      isDeleted: true,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const listStores = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };
    const stores = await getFinanceStores(ctx, userId, userGroupIds, scopeArgs);

    return stores.map((store) => ({
      id: store._id,
      name: store.name,
      groupId: store.groupId,
      userId: store.userId,
    }));
  },
});
