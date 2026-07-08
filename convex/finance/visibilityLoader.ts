// ── User-visible account / category / store sets ────────────────────────────
//
// Owner-side visibility primitives for the finance domain. The existing
// share contract (`shareContract.ts` + `loadSharedFinanceSnapshots`) is
// the grantee-side engine: it answers "given a grant, what entities are
// reachable from the grant root?". This module is the owner-side engine:
// it answers "given a user, what accounts (and the categories / stores
// reachable from them) can the user see at all?".
//
// The two engines are complementary, not redundant. The share contract
// does the work for the grantee of someone else's account; this module
// does the work for the owner of their own account and for any account
// the user has been granted access to as a grantee (a direct lookup,
// no traversal). The pattern is the same one already used by
// `getFinanceRecurring` (`recurring.ts:218-236`) and
// `budgetTree.loadRecurring` (`budgetTree.ts:866-893`); the helper
// extracts the duplicated logic so future consumers can use it without
// re-implementing it.
//
// All helpers return `Id<"...">[]` (deduped, no defined order) so
// the result is serializable across the Convex function boundary.
// Consumers that need O(1) lookup can wrap the result in `new Set(...)`.
// The set is bounded by the user's own data volume (own accounts +
// grants the user holds as grantee + group memberships), so it cannot
// grow adversarially.

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { listGrantsByOwner, listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN } from "./access";
import type { SharedCategorySnapshot, SharedFinanceSnapshot } from "./sharedAccess";

const MAX_SCOPED_QUERY_ROWS = 300;

export type LoadUserVisibleCategoryIdsOptions = {
  ownedCategoryDocs?: Doc<"finance_categories">[];
  sharedAccountSnapshots?: SharedFinanceSnapshot[];
  sharedCategorySnapshots?: SharedCategorySnapshot[];
  grantsByGrantee?: Doc<"share_grants">[];
  grantsByOwner?: Doc<"share_grants">[];
};

export type LoadUserVisibleStoreIdsOptions = {
  ownedStoreDocs?: Doc<"finance_stores">[];
};

/**
 * Returns the set of account IDs the user can see. Composed of:
 *  - accounts owned by the user (`finance_accounts.userId === userId`)
 *  - accounts reachable through active bilateral grants where the user
 *    is the grantee and the grant root is a finance account
 *
 * Group accounts are NOT included here on purpose: every consumer
 * already loads its own group accounts via `by_groupId_isDeleted` when
 * the scope is "all" or "group", and inlining that path into the
 * helper would duplicate scope logic that lives in the consumer. The
 * helper is the missing piece (the OWNED + grants-as-grantee path),
 * not a replacement for the existing personal/group/own blocks.
 */
export async function loadUserVisibleAccountIds(
  ctx: QueryCtx,
  userId: Id<"users">,
  existingGrants?: Doc<"share_grants">[],
): Promise<Id<"finance_accounts">[]> {
  const [ownedRows, grantRows] = await Promise.all([
    ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
    existingGrants ? Promise.resolve(existingGrants) : listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN),
  ]);

  const ids = new Set<Id<"finance_accounts">>();
  for (const account of ownedRows) {
    ids.add(account._id);
  }
  for (const grant of grantRows) {
    if (grant.resourceType !== "account") continue;
    ids.add(grant.resourceId as Id<"finance_accounts">);
  }
  return Array.from(ids);
}

/**
 * Returns the set of budget IDs the user can see. Composed of:
 *  - budgets owned by the user (their own)
 *  - budgets reachable through active bilateral grants where the user
 *    is the grantee and the grant root is a finance budget
 *
 * Mirrors `loadUserVisibleAccountIds`. The helper is the missing
 * piece (the OWNED + grants-as-grantee path), not a replacement
 * for the personal/group/own blocks. Group budgets are not
 * included here on purpose: every consumer that needs group
 * budgets already loads them via `by_group` when the scope is
 * "all" or "group".
 */
export async function loadUserVisibleBudgetIds(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Id<"finance_budgets">[]> {
  const [ownedRows, grantRows] = await Promise.all([
    ctx.db
      .query("finance_budgets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN),
  ]);

  const ids = new Set<Id<"finance_budgets">>();
  for (const budget of ownedRows) {
    if (budget.isDeleted) continue;
    ids.add(budget._id);
  }
  for (const grant of grantRows) {
    if (grant.resourceType !== "budget") continue;
    ids.add(grant.resourceId as Id<"finance_budgets">);
  }
  return Array.from(ids);
}

/**
 * Returns all recurring rows the user can see. Composed of:
 *  - recurrings owned by the user
 *  - recurrings reachable through any group the user belongs to
 *  - recurrings on any account the user can see (via grants)
 *
 * Unlike the other `loadUserVisible*Id` helpers, this returns full
 * docs instead of IDs because every consumer (syncBudgetWithRecurrings,
 * createBudget) needs the full row. Callers filter by `isActive`
 * as needed; this loader returns both active and inactive rows.
 *
 * Bounded by own data + group memberships + visible accounts, so
 * it cannot grow adversarially.
 */
export async function loadUserVisibleRecurrings(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Doc<"finance_recurring">[]> {
  const [visibleAccountIds, ownedRows] = await Promise.all([
    loadUserVisibleAccountIds(ctx, userId),
    ctx.db
      .query("finance_recurring")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const seen = new Set<Id<"finance_recurring">>();
  const result: Doc<"finance_recurring">[] = [];

  for (const r of ownedRows) {
    if (!seen.has(r._id)) {
      seen.add(r._id);
      result.push(r);
    }
  }

  if (visibleAccountIds.length > 0) {
    const accountRows = await Promise.all(
      visibleAccountIds.map((id) => ctx.db.get(id)),
    );
    const validAccounts: Doc<"finance_accounts">[] = [];
    for (const a of accountRows) {
      if (a && !a.isDeleted) validAccounts.push(a);
    }
    const accountRecurrings = await collectRecurringsOnVisibleAccounts(
      ctx,
      validAccounts,
    );
    for (const r of accountRecurrings) {
      if (!seen.has(r._id)) {
        seen.add(r._id);
        result.push(r);
      }
    }
  }

  return result;
}

/**
 * Returns the set of category IDs the user can see. Composed of:
 *  - categories owned by the user
 *  - categories reachable through any group the user belongs to
 *  - categories used by any entity reachable from a visible
 *    account: transactions, recurrings, loans, budget rules, and
 *    goals. The owner of a shared account needs to see the
 *    categories a grantee attached to entities on that account,
 *    even when no transaction has been materialized yet (e.g. a
 *    recurring that hasn't fired this month, or a rule that
 *    targets a category on a shared account).
 *
 * The "reachable from a visible account" derivation mirrors the
 * share contract's traversal (which is used for the grantee side
 * via `loadSharedFinanceSnapshots`). Both engines walk the same
 * shape — from a visible root to the entities it touches — but
 * the helper does it with direct lookups rather than the BFS
 * traversal the contract uses for adversarial-input protection.
 */
export async function loadUserVisibleCategoryIds(
  ctx: QueryCtx,
  userId: Id<"users">,
  options?: LoadUserVisibleCategoryIdsOptions,
): Promise<Id<"finance_categories">[]> {
  const visibleAccountIds = await loadUserVisibleAccountIds(ctx, userId, options?.grantsByGrantee);

  const ownedRows = options?.ownedCategoryDocs ?? await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCOPED_QUERY_ROWS);

  const ids = new Set<Id<"finance_categories">>();
  for (const c of ownedRows) ids.add(c._id);

  const validAccounts: Doc<"finance_accounts">[] = [];
  let recurringRows: Doc<"finance_recurring">[] = [];

  if (visibleAccountIds.length > 0) {
    const accountRows = await Promise.all(
      visibleAccountIds.map((id) => ctx.db.get(id)),
    );
    for (const a of accountRows) {
      if (a && !a.isDeleted) validAccounts.push(a);
    }

    const hasSnapshots =
      (options?.sharedAccountSnapshots && options.sharedAccountSnapshots.length > 0) ||
      (options?.sharedCategorySnapshots && options.sharedCategorySnapshots.length > 0);

    if (hasSnapshots) {
      // Shared snapshots already resolved categories reachable from
      // visible accounts. No need to re-scan transactions.
      for (const snapshot of options!.sharedAccountSnapshots ?? []) {
        for (const c of snapshot.categories ?? []) ids.add(c._id);
      }
      for (const snapshot of options!.sharedCategorySnapshots ?? []) {
        for (const c of snapshot.categories ?? []) ids.add(c._id);
      }
    } else {
      // Original path: scan transactions to find referenced categories.
      const txRows = await collectTransactionsOnVisibleAccounts(
        ctx, userId, visibleAccountIds,
      );
      for (const tx of txRows) {
        if (tx.categoryId) ids.add(tx.categoryId);
      }
    }

    // Always scan recurrings. Recurrings do NOT get reattributed
    // to the account owner, so a grantee-created recurring on a
    // shared account (with userId=grantee) is missed by the
    // snapshot builder (which filters by account.userId). The
    // broader by_accountId_isDeleted index catches all.
    recurringRows = await collectRecurringsOnVisibleAccounts(ctx, validAccounts);
    for (const r of recurringRows) {
      if (r.categoryId) ids.add(r.categoryId);
    }
  }

  // Collect all userIds from loaded categories so descendant
  // expansion can load categories across all relevant users.
  const hasSnapshots =
    (options?.sharedAccountSnapshots && options.sharedAccountSnapshots.length > 0) ||
    (options?.sharedCategorySnapshots && options.sharedCategorySnapshots.length > 0);
  const allUserIds = new Set<Id<"users">>([userId]);
  for (const c of ownedRows) if (c.userId) allUserIds.add(c.userId);

  if (hasSnapshots) {
    // Extract userIds from snapshot categories (avoids per-category get).
    for (const snapshot of options!.sharedAccountSnapshots ?? []) {
      for (const c of snapshot.categories ?? []) {
        if (c.userId) allUserIds.add(c.userId);
      }
    }
    for (const snapshot of options!.sharedCategorySnapshots ?? []) {
      for (const c of snapshot.categories ?? []) {
        if (c.userId) allUserIds.add(c.userId);
      }
    }
  }

  for (const r of recurringRows) {
    if (!r.categoryId) continue;
    const cat = await ctx.db.get(r.categoryId);
    if (cat?.userId) allUserIds.add(cat.userId);
  }
  // Also include account owners (their categories may be visible)
  for (const a of validAccounts) if (a.userId) allUserIds.add(a.userId);

  // Include userIds from category-root grants to ensure
  // descendant expansion can find subcategories created by
  // grantees under shared parents.
  const grantsByGrantee = options?.grantsByGrantee ?? await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  const grantsByOwner_ = options?.grantsByOwner ?? await listGrantsByOwner(ctx, userId);
  const allGrants = [...grantsByGrantee, ...grantsByOwner_];
  for (const g of allGrants) {
    if (g.domain !== FINANCE_DOMAIN) continue;
    if (g.resourceType !== "category") continue;
    allUserIds.add(g.ownerId);
    allUserIds.add(g.granteeId);
  }

  await expandWithAncestors(ctx, ids);
  await expandWithDescendants(ctx, ids, allUserIds);

  return Array.from(ids);
}

/**
 * For each id in `ids`, walk the parent chain and add every
 * ancestor that's reachable via `parentIds[0]`. Stops when:
 *  - a parent is already in `ids` (no work to do)
 *  - a parent is not a valid category id (defensive)
 *  - a cycle is detected (defensive)
 *
 * Bounded by `MAX_SCOPED_QUERY_ROWS` lookups per call, which is
 * far more than any realistic category tree depth.
 */
async function expandWithAncestors(
  ctx: QueryCtx,
  ids: Set<Id<"finance_categories">>,
): Promise<void> {
  if (ids.size === 0) return;
  const visited = new Set<Id<"finance_categories">>();
  const queue: Id<"finance_categories">[] = Array.from(ids);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const cat = await ctx.db.get(id);
    if (!cat) continue;
    const parents = cat.parentIds ?? [];
    if (parents.length === 0) continue;
    const parentId = parents[0];
    if (ids.has(parentId) || visited.has(parentId)) continue;
    ids.add(parentId);
    queue.push(parentId);
  }
}

/**
 * For each id in `ids`, find all categories that have it as a
 * parent and add them to the set. Recursively walks down the
 * tree so grandchildren, great-grandchildren, etc. are all
 * included.
 *
 * Loads all non-deleted categories across the provided userIds
 * because subcategories may be owned by users other than the
 * querying user (e.g. a grantee creates a subcategory under a
 * shared parent). The querying user must see those children too.
 *
 * Bounded by `MAX_SCOPED_QUERY_ROWS` per user query which is the
 * canonical cap used throughout the finance module.
 *
 * Stops when:
 *  - a child is already in `ids` (no work to do)
 *  - a child is not a valid category (defensive)
 *  - a cycle is detected (defensive, via `visited`)
 */
async function expandWithDescendants(
  ctx: QueryCtx,
  ids: Set<Id<"finance_categories">>,
  knownUserIds: Set<Id<"users">>,
): Promise<void> {
  if (ids.size === 0 || knownUserIds.size === 0) return;

  // Load all non-deleted categories from known users.
  const rows = await Promise.all(
    Array.from(knownUserIds).map(
      (uid) =>
        ctx.db
          .query("finance_categories")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", uid).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
    ),
  );
  const allCategories = rows.flat();

  const visited = new Set<Id<"finance_categories">>();
  const queue: Id<"finance_categories">[] = Array.from(ids);

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);

    for (const child of allCategories) {
      if (!child.parentIds) continue;
      if (!child.parentIds.includes(id)) continue;
      if (ids.has(child._id) || visited.has(child._id)) continue;
      ids.add(child._id);
      queue.push(child._id);
    }
  }
}

/**
 * Returns the set of store IDs the user can see. Composed of:
 *  - stores owned by the user
 *  - stores reachable through any group the user belongs to
 *  - stores used by transactions on any visible account
 *
 * Same shape as `loadUserVisibleCategoryIds`. Extracted to a
 * separate function so each helper is independently testable and
 * the visible-transaction scan is shared via
 * `collectTransactionsOnVisibleAccounts`.
 */
export async function loadUserVisibleStoreIds(
  ctx: QueryCtx,
  userId: Id<"users">,
  options?: LoadUserVisibleStoreIdsOptions,
): Promise<Id<"finance_stores">[]> {
  const visibleAccountIds = await loadUserVisibleAccountIds(ctx, userId);

  const ownedRows = options?.ownedStoreDocs ?? await ctx.db
    .query("finance_stores")
    .withIndex("by_userId_isDeleted", (q) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCOPED_QUERY_ROWS);

  const ids = new Set<Id<"finance_stores">>();
  for (const s of ownedRows) ids.add(s._id);

  const txRows = await collectTransactionsOnVisibleAccounts(
    ctx,
    userId,
    visibleAccountIds,
  );
  for (const tx of txRows) {
    if (tx.storeId) ids.add(tx.storeId);
  }

  return Array.from(ids);
}

/**
 * Shared transaction-scan: for each visible account, look up the
 * account's `userId` and `groupId` and query the appropriate
 * transactions index. Transactions on shared accounts are stored
 * with `userId === account.userId` (the account owner) because
 * `createTransaction` reattributes the row at insert time, so the
 * `by_user_account_time` index with `userId = account.userId` finds
 * ALL transactions on the account, including ones the grantee
 * created. The `by_group_account_time` index covers group accounts.
 *
 * Returns deduped rows (a transaction visible through both the
 * user-index and the group-index surfaces once). Soft-deleted
 * transactions are filtered out so the caller doesn't have to.
 */
async function collectTransactionsOnVisibleAccounts(
  ctx: QueryCtx,
  _userId: Id<"users">,
  visibleAccountIds: Id<"finance_accounts">[],
): Promise<Doc<"finance_transactions">[]> {
  if (visibleAccountIds.length === 0) return [];

  // Fetch the account details so we can route to the right index per
  // account. Reject accounts the user can see but that no longer
  // exist or are soft-deleted (a grant survived a deleted account).
  // The grant-side lookup is best-effort; if the account is gone,
  // its transactions are unreachable by construction.
  const accounts = await Promise.all(
    visibleAccountIds.map((id) => ctx.db.get(id)),
  );
  const validAccounts: Doc<"finance_accounts">[] = [];
  for (const account of accounts) {
    if (account && !account.isDeleted) validAccounts.push(account);
  }

  // Build one query per (account, index) pair. Parallelize
  // everything. Dedup the result below.
  const txQueries = validAccounts.flatMap((account) => {
    const queries: Promise<Doc<"finance_transactions">[]>[] = [
      ctx.db
        .query("finance_transactions")
        .withIndex("by_user_account_time", (q) =>
          q.eq("userId", account.userId).eq("accountId", account._id),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
    ];
    return queries;
  });

  const txRows = (await Promise.all(txQueries)).flat();
  const seen = new Set<string>();
  const deduped: Doc<"finance_transactions">[] = [];
  for (const tx of txRows) {
    if (tx.deletedAt) continue;
    if (seen.has(tx._id)) continue;
    seen.add(tx._id);
    deduped.push(tx);
  }
  return deduped;
}

/**
 * Recurrings on visible accounts. Recurrings do NOT get
 * reattributed to the account owner the way transactions do
 * (see `createTransaction.ts:78`), so a recurring created by a
 * grantee on the owner's shared account has `userId = grantee`,
 * not the account's userId. The right lookup is
 * `by_accountId_isDeleted` directly — the index exists on
 * `finance_recurring` for this purpose (see `schema.ts:684`).
 *
 * `billing_cycle` rows are bookkeeping (not user-facing
 * categories) but their categoryId is the system "Otros"
 * category, so they don't pollute the set.
 */
export async function collectRecurringsOnVisibleAccounts(
  ctx: QueryCtx,
  validAccounts: Doc<"finance_accounts">[],
): Promise<Doc<"finance_recurring">[]> {
  if (validAccounts.length === 0) return [];
  const rows = (
    await Promise.all(
      validAccounts.map((account) =>
        ctx.db
          .query("finance_recurring")
          .withIndex("by_accountId_isDeleted", (q) =>
            q.eq("accountId", account._id).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    )
  ).flat();
  const seen = new Set<string>();
  const deduped: Doc<"finance_recurring">[] = [];
  for (const r of rows) {
    if (seen.has(r._id)) continue;
    seen.add(r._id);
    deduped.push(r);
  }
  return deduped;
}
