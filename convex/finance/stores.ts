import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots, loadSharedStoreSnapshots } from "./sharedAccess";
import { requireAccessibleStore } from "./transactionHelpers";
import { loadUserVisibleStoreIds } from "./visibilityLoader";
import { listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN } from "./access";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new ConvexError({ code: "finance_name_required" });
  }
  return name;
}

export type FinanceStoreData = {
  name: string;
};

const MAX_SCOPED_QUERY_ROWS = 300;

export async function getFinanceStores(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_stores">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  // Load grants once for all downstream consumers.
  const grantsByGrantee = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);

  // Stores reachable via bilateral grants
  const [financeSnapshots, storeSnapshots] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope, grantsByGrantee),
    loadSharedStoreSnapshots(ctx, userId, normalizedScope, grantsByGrantee),
  ]);
  const sharedViaAccount = collectSharedDocs(financeSnapshots, (snapshot) => snapshot.stores);
  const sharedViaStore = storeSnapshots.map((snapshot) => snapshot.store);

  if (normalizedScope.scope === "shared") {
    return dedupeById([...sharedViaAccount, ...sharedViaStore]);
  }

  // Query owned stores once and pass to visibility loader.
  const ownedRows = await ctx.db
    .query("finance_stores")
    .withIndex("by_userId", (q) => q.eq("userId", userId),
    )
    .take(MAX_SCOPED_QUERY_ROWS);

  const visibleStoreIds = await loadUserVisibleStoreIds(ctx, userId, {
    ownedStoreDocs: ownedRows,
  });

  // Only fetch store docs not already loaded via owned/shared rows.
  const loadedStoreIds = new Set<string>();
  for (const s of ownedRows) loadedStoreIds.add(s._id);
  for (const s of sharedViaAccount) loadedStoreIds.add(s._id);
  for (const s of sharedViaStore) loadedStoreIds.add(s._id);
  const missingStoreIds = visibleStoreIds.filter((id) => !loadedStoreIds.has(id));
  const visibleStoreDocs = (
    await Promise.all(missingStoreIds.map((id) => ctx.db.get(id)))
  ).filter((row): row is Doc<"finance_stores"> => row !== null );

  return dedupeById([
    ...ownedRows,
    ...sharedViaAccount,
    ...sharedViaStore,
    ...visibleStoreDocs,
  ]);
}

export function readStoreData(item: Doc<"finance_stores">): FinanceStoreData {
  return {
    name: item.name,
  };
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
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const now = Date.now();

    const id = await ctx.db.insert("finance_stores", {
      userId,
      name: normalizeName(args.name),
      createdAt: now,
      updatedAt: now,
    });

    await bumpWatermark(ctx, userId);
    await bumpWatermarksForResource(ctx, "store", id);
    return { id };
  },
});

export const updateStore = mutation({
  args: {
    storeId: v.id("finance_stores"),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const store = await requireAccessibleStore(ctx, userId, args.storeId);

    await ctx.db.patch(store._id, {
      name: args.name !== undefined ? normalizeName(args.name) : store.name,
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, store.userId);
    await bumpWatermarksForResource(ctx, "store", store._id);
    return { ok: true };
  },
});

export const deleteStore = mutation({
  args: {
    storeId: v.id("finance_stores"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const store = await requireAccessibleStore(ctx, userId, args.storeId);

    await ctx.db.delete(store._id);
    await bumpWatermark(ctx, store.userId);
    await bumpWatermarksForResource(ctx, "store", store._id);

    return { ok: true };
  },
});

export const listStores = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const scopeArgs = { scope: args.scope };
    const stores = await getFinanceStores(ctx, userId, scopeArgs);

    return stores.map((store) => ({
      id: store._id,
      name: store.name,
      userId: store.userId,
    }));
  },
});
