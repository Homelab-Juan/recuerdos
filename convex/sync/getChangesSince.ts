import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { action, internalQuery, type QueryCtx } from "../_generated/server";
import { listGrantsByOwner, listGrantsForGrantee, type GrantListCache } from "../shared/sharing/grants";
import {
  expandCategoryAncestors,
  loadSharedFinanceSnapshots,
  type SharedFinanceSnapshot,
  type SharedSnapshotCache,
  type SharedSnapshotLoadOptions,
} from "../finance/sharedAccess";
import { FINANCE_DOMAIN } from "../finance/access";
import type { ScopeArgs } from "../finance/scope";
import { hasBudgetGrant, loadOwnerOrGranteeChanges } from './grants';
import { TABLE_MAP, type TableName, TABLES, SERVER_WRITE_ONLY_TABLES, type SyncTableStrategy, TABLE_SYNC_STRATEGY } from './strategies';

// Per-table sync strategy is defined in ./strategies.ts (data-only module).


type SyncChangeRow = {
  tableName: string;
  recordId: string;
  convexId: string;
  operation: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  serverTimestamp: number;
};

type PullCursor = {
  tableIndex: number;
  /** Offset into the filtered, user-scoped result set for the current table. */
  offset: number;
};

/**
 * Invocation-scoped caches shared by every table branch of a single
 * getChangesSinceImpl call. Created fresh in the handler so nothing leaks
 * between query invocations or between the owner and grantee sides of a call:
 * grant lists are cached per (granteeId, domain) / ownerId key, and shared
 * root snapshots are cached per (ownerId, resourceType, resourceId).
 */
type SharedPullCache = {
  grantCache: GrantListCache;
  snapshotCache: SharedSnapshotCache;
  snapshotLoadOptions: SharedSnapshotLoadOptions;
  /** Full shared snapshot array for this invocation (null until first load). */
  snapshots: SharedFinanceSnapshot[] | null;
};

/**
 * Load the grantee's complete shared finance snapshots once per invocation
 * and reuse them for every table branch (via_grants snapshot tables, the
 * via_loans shared-loan discovery). The per-root `snapshotCache` guarantees
 * each distinct root is built at most once even on a cache miss.
 */
async function loadSharedSnapshotsCached(
  ctx: QueryCtx,
  userId: Id<"users">,
  pullCache: SharedPullCache,
): Promise<SharedFinanceSnapshot[]> {
  if (!pullCache.snapshots) {
    pullCache.snapshots = await loadSharedFinanceSnapshots(
      ctx,
      userId,
      { scope: "all" } satisfies ScopeArgs,
      undefined,
      pullCache.snapshotCache,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
  }
  return pullCache.snapshots;
}

function toSyncRow(
  tableName: TableName,
  doc: { _id: string } & Record<string, unknown>,
  now: number,
  extraPayload?: Record<string, unknown>,
): SyncChangeRow {
  const isDeletion = tableName === "sync_deletions";
  const targetId = isDeletion ? (doc.recordId as string) : doc._id;
  // Document watermark: stamp the row's own time field — updatedAt, deletedAt
  // for tombstones, else _creationTime — instead of the query time. A
  // query-time cursor permanently skips undecryptable rows older than the pull
  // overlap once the key arrives (their document time falls below the next
  // `since`). The provider's max()/rewind pinning then operates on document
  // time, so skipped rows are re-fetched while the key is missing and
  // delivered once it arrives.
  const docTime = doc.updatedAt ?? doc.deletedAt ?? doc._creationTime;
  return {
    tableName: isDeletion ? (doc.tableName as string) : tableName,
    recordId: targetId,
    convexId: targetId,
    operation: isDeletion ? "delete" : "insert",
    payload: isDeletion ? {} : { ...doc, ...extraPayload },
    serverTimestamp: typeof docTime === "number" ? docTime : now,
  };
}

/**
 * Load every row (changed since `since`) for one table using index pushdown.
 * Uses `.gte(timeField, since)` on the appropriate index instead of
 * full `.collect()` + JS `.filter(isChangedSince)`, eliminating ~91% I/O
 * on zero-change polls.
 *
 * Tables with `updatedAt` use their `by_*_updatedAt` composite index.
 * Tables without `updatedAt` use `_creationTime` (auto-appended to every index).
 * Child tables (exercises, loan rate periods / amortization) are loaded via
 * the parent's ownership index with the same pushdown.
 */
async function loadUserTableChanges(
  ctx: { db: any },
  tableName: TableName,
  userId: Id<"users">,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const strategy = TABLE_SYNC_STRATEGY[tableName];
  const table = TABLE_MAP[tableName];

  if (strategy.kind === "user") {
    const field = strategy.field ?? "userId";
    return await ctx.db
      .query(table)
      .withIndex(strategy.index, (q: any) => q.eq(field, userId).gte(strategy.timeField, since))
      .collect();
  }

  if (strategy.kind === "via_grants") {
    return await loadViaGrantsTableChanges(ctx as QueryCtx, userId, tableName, since, pullCache);
  }

  if (strategy.kind === "owner_or_grantee") {
    return await loadOwnerOrGranteeChanges(ctx as QueryCtx, userId, since, strategy.timeField);
  }

  if (strategy.kind === "via_routines") {
    const routines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect();
    const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
    for (const routine of routines) {
      const exercises = await ctx.db
        .query("fitness_exercises")
        .withIndex("by_routine_updatedAt", (q: any) => q.eq("routineId", routine._id).gte(strategy.timeField, since))
        .collect();
      for (const ex of exercises) {
        out.push({ ...ex, userId });
      }
    }
    return out;
  }

  // via_loans
  const loans = await ctx.db
    .query("finance_loans")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .collect();
  // A grantee must also receive the children of loans that were shared to
  // them. The loan ROOT rows reach grantees via loadSharedFinanceSnapshots
  // (the same snapshot source sharedAccess.ts uses for the via_grants root
  // tables) — enumerate those loans too so their rate periods / amortization
  // events are pulled. Dedupe by loan _id so each parent is queried once.
  const sharedSnapshots = await loadSharedSnapshotsCached(
    ctx as QueryCtx,
    userId,
    pullCache,
  );
  const seenLoanIds = new Set<string>();
  for (const loan of loans) seenLoanIds.add(loan._id);
  for (const snapshot of sharedSnapshots) {
    for (const loan of snapshot.loans) seenLoanIds.add(loan._id);
  }
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
  for (const loanId of seenLoanIds) {
    const children = await ctx.db
      .query(table)
      .withIndex(strategy.childIndex, (q: any) => q.eq("loanId", loanId).gte(strategy.timeField, since))
      .collect();
    for (const child of children) {
      out.push(child);
    }
  }
  return out;
}

async function loadOwnedFinanceRows(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const table = TABLE_MAP[tableName];
  switch (tableName) {
    case "finance_accounts":
    case "finance_categories":
    case "finance_stores":
    case "finance_recurring":
    case "finance_loans":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_userId_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    case "finance_transactions":
    case "finance_budgets":
    case "finance_budget_rules":
    case "finance_goals":
    case "finance_split_items":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_user_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    case "finance_investment_groups":
    case "finance_investment_assets":
    case "finance_wealth_allocations":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_userId_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    default:
      return [];
  }
}

async function loadViaGrantsTableChanges(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const owned = await loadOwnedFinanceRows(ctx, userId, tableName, since);
  const shared = await loadSharedFinanceEntities(ctx, userId, tableName, since, pullCache);
  const seen = new Set<string>();
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
  for (const row of [...owned, ...shared]) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    out.push(row);
  }
  return out;
}

/**
 * Load finance rows that are visible to a grantee because another user shared
 * a finance resource with them. Used for the `via_grants` sync strategy.
 *
 * - Accounts and transactions are loaded directly (transactions use the
 *   `by_accountId_updatedAt` index added in Phase 1).
 * - All other finance tables are derived from the shared snapshots produced by
 *   `loadSharedFinanceSnapshots` and filtered by `updatedAt`.
 *
 * Also handles the **owner-side cascade**: when the user owns accounts that
 * have been shared with grantees, entities created by grantees on those
 * accounts (e.g. categories, stores) must be synced back to the owner.
 * Without this, the owner would never see categories a grantee created and
 * used in transactions on the owner's account.
 */
async function loadSharedFinanceEntities(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  if (tableName === "finance_accounts") {
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const out: Doc<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId && account.updatedAt >= since) {
        out.push(account);
      }
    }
    return out;
  }

  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];

  if (tableName === "finance_transactions") {
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const accountIds: Id<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId) {
        accountIds.push(account._id);
      }
    }
    for (const accountId of accountIds) {
      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_accountId_updatedAt", (q) => q.eq("accountId", accountId).gte("updatedAt", since))
        .collect();
      out.push(...txs);
    }
    return out;
  }

  if (tableName === "finance_split_items") {
    // Split items are owned by their parent transaction's owner, so a
    // grantee's own `by_user_updatedAt` pull never sees them. Load the split
    // items of transactions on accounts shared to this user instead (the same
    // account-grant lookup the finance_transactions branch above uses), gated
    // by each item's own updatedAt. Parents are gated by updatedAt too: every
    // split-item write also bumps the parent (splits.ts applySplit patches the
    // parent with updatedAt), so no changed item is missed.
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const accountIds: Id<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId) {
        accountIds.push(account._id);
      }
    }
    const parentIds: Id<"finance_transactions">[] = [];
    const seenTx = new Set<string>();
    for (const accountId of accountIds) {
      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_accountId_updatedAt", (q) => q.eq("accountId", accountId).gte("updatedAt", since))
        .collect();
      for (const tx of txs) {
        if (seenTx.has(tx._id)) continue;
        seenTx.add(tx._id);
        parentIds.push(tx._id);
      }
    }
    // Same indexed per-parent lookup as splitExpansion.batchLoadSplitItems,
    // parallelized over the parent set rather than one serial query per parent.
    const itemsPerParent = await Promise.all(
      parentIds.map((parentId) =>
        ctx.db
          .query("finance_split_items")
          .withIndex("by_transaction_order", (q) => q.eq("transactionId", parentId))
          .collect(),
      ),
    );
    for (const items of itemsPerParent) {
      for (const item of items) {
        if (typeof item.updatedAt === "number" && item.updatedAt >= since) out.push(item);
      }
    }
    return out;
  }

  const snapshots = await loadSharedSnapshotsCached(ctx, userId, pullCache);

  const filterSharedCategoriesSince = (
    categories: Doc<"finance_categories">[],
  ): Doc<"finance_categories">[] => {
    const changedIds = new Set(
      categories
        .filter((category) => category.updatedAt >= since)
        .map((category) => category._id),
    );
    const requiredAncestors = new Set<Id<"finance_categories">>();

    // Keep the parent chain for changed categories. `parentIds` stores the
    // complete ancestor path, so this also preserves older ancestors needed by
    // the local category tree.
    for (const category of categories) {
      if (!changedIds.has(category._id)) continue;
      for (const parentId of category.parentIds ?? []) {
        requiredAncestors.add(parentId);
      }
    }

    return categories.filter(
      (category) =>
        category.updatedAt >= since || requiredAncestors.has(category._id),
    );
  };

  switch (tableName) {
    case "finance_categories":
      for (const snapshot of snapshots) {
        for (const doc of filterSharedCategoriesSince(snapshot.categories)) {
          out.push(doc);
        }
      }
      break;
    case "finance_stores":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.stores) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_recurring":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.recurring) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_loans":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.loans) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_budgets":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.budgets) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_budget_rules":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.budgetRules) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_goals":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.goals) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    default:
      return [];
  }

  // ── Owner-side cascade: entities created by grantees on accounts the ──
  //    user owns. The owner's own rows are loaded via `loadOwnedFinanceRows`;
  //    the grantee-side entities via the snapshots above. But entities
  //    created by a grantee on the owner's shared account (e.g. a category
  //    used in a transaction) belong to the grantee, not the owner, so they
  //    are missed by both paths. This cascade fills that gap.
  const ownerGrants = await listGrantsByOwner(
    ctx,
    userId,
    pullCache.grantCache,
    pullCache.snapshotLoadOptions,
  );
  const accountGrants = ownerGrants.filter(
    (g) => g.domain === FINANCE_DOMAIN && g.resourceType === "account",
  );
  if (accountGrants.length > 0 && (tableName === "finance_categories" || tableName === "finance_stores")) {
    for (const grant of accountGrants) {
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (!account || account.userId !== userId) continue;

      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_account_day", (q) => q.eq("accountId", account._id))
        .collect();

      if (tableName === "finance_categories") {
        const catIds = new Set<Id<"finance_categories">>();
        for (const tx of txs) {
          if (tx.categoryId) catIds.add(tx.categoryId);
        }
        // Include ancestors so a container parent (referenced only via a
        // child's `parentIds`) still reaches the owner — the local tree
        // needs the full path. Ancestors are delivered even when older
        // than `since`; the originally-referenced ids keep the gate.
        const expanded = await expandCategoryAncestors(ctx, catIds);
        for (const catId of expanded) {
          const cat = await ctx.db.get(catId);
          if (cat && (cat.updatedAt >= since || !catIds.has(cat._id))) out.push(cat);
        }
      } else {
        // finance_stores
        const storeIds = new Set<Id<"finance_stores">>();
        for (const tx of txs) {
          if (tx.storeId) storeIds.add(tx.storeId);
        }
        for (const storeId of storeIds) {
          const store = await ctx.db.get(storeId);
          if (store && store.updatedAt >= since) out.push(store);
        }
      }
    }
  }

  return out;
}



// Internal query that owns all ctx.db access. Exposed as a public action so the
// client can call it via ConvexSyncProvider without Convex treating it as a
// reactive subscription (queries are re-executed on every write to any table
// they read, which was 143MB of DB I/O across 23 tables).
//
// Reads are user-scoped via indexes (see TABLE_SYNC_STRATEGY). Each invocation
// loads exactly one table for the caller (never a global multi-tenant scan),
// then paginates that filtered set by offset.
export const getChangesSinceImpl = internalQuery({
  args: {
    since: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const batchSize = args.batchSize ?? 200;
    const now = Date.now();
    const results: SyncChangeRow[] = [];

    if (!userId) return { results, cursor: null, hasMore: false };

    // Invocation-scoped caches for shared data. One instance per query call:
    // grants and shared-root snapshots are loaded at most once per invocation
    // and shared by every table branch this call walks. A fresh instance per
    // call guarantees grant revocations and new grants are always picked up
    // on the next pull — nothing survives between invocations.
    const pullCache: SharedPullCache = {
      grantCache: new Map(),
      snapshotCache: new Map(),
      snapshotLoadOptions: { paginate: false },
      snapshots: null,
    };

    // Cursor v2: { tableIndex, offset } into the user-scoped filtered set.
    // Legacy v1 cursors used { tableIndex, continueCursor: { t, id } }; treat
    // those as a restart of that table (offset 0) so old clients recover.
    let tableIndex = 0;
    let offset = 0;
    if (args.cursor) {
      try {
        const raw = JSON.parse(args.cursor) as {
          tableIndex?: number;
          offset?: number;
        };
        tableIndex = raw.tableIndex ?? 0;
        offset = typeof raw.offset === "number" ? raw.offset : 0;
      } catch {
        tableIndex = 0;
        offset = 0;
      }
    }

    // Skip empty tables cheaply: walk forward until we find one with changes or
    // exhaust TABLES. Each empty table is still one indexed collect (user-scoped,
    // typically tiny). Cap the number of empty tables per call so a sparse
    // account does not open 23 queries in one transaction.
    const maxEmptyTables = 6;
    let emptyVisited = 0;

    while (tableIndex < TABLES.length) {
      const tableName = TABLES[tableIndex];
      const changed = await loadUserTableChanges(
        ctx,
        tableName,
        userId,
        args.since,
        pullCache,
      );

      // Stable order for offset pagination across calls.
      changed.sort((a, b) => {
        if (a._creationTime !== b._creationTime) {
          return b._creationTime - a._creationTime;
        }
        return a._id < b._id ? 1 : a._id > b._id ? -1 : 0;
      });

      if (changed.length === 0) {
        tableIndex++;
        offset = 0;
        emptyVisited++;
        if (emptyVisited >= maxEmptyTables && tableIndex < TABLES.length) {
          return {
            results,
            cursor: JSON.stringify({
              tableIndex,
              offset: 0,
            } satisfies PullCursor),
            hasMore: true,
          };
        }
        continue;
      }

      const page = changed.slice(offset, offset + batchSize);
      for (const doc of page) {
        results.push(toSyncRow(tableName, doc, now));
      }

      if (offset + batchSize < changed.length) {
        return {
          results,
          cursor: JSON.stringify({
            tableIndex,
            offset: offset + batchSize,
          } satisfies PullCursor),
          hasMore: true,
        };
      }

      // This table is done. Point the cursor at the next table (if any).
      const nextTable = tableIndex + 1;
      return {
        results,
        cursor:
          nextTable < TABLES.length
            ? JSON.stringify({
                tableIndex: nextTable,
                offset: 0,
              } satisfies PullCursor)
            : null,
        hasMore: nextTable < TABLES.length,
      };
    }

    console.log('[sync] getChangesSinceImpl: returning', {
      totalResults: results.length,
      userId,
      since: args.since,
      cursor: args.cursor,
      finalCursor: null,
      finalHasMore: false,
    });
    return { results, cursor: null, hasMore: false };
  },
});

// Thin action wrapper. Actions are not reactive subscriptions, so this does not
// re-execute on every write. The actual DB work happens in `getChangesSinceImpl`.
export const getChangesSince: any = action({
  args: {
    since: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    ctx.runQuery(internal.sync.index.getChangesSinceImpl, args),
});
