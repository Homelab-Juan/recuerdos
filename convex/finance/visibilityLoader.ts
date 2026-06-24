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
import { FINANCE_SHARE_DOMAIN_ID } from "./shareTraversal";

const MAX_SCOPED_QUERY_ROWS = 300;
const MAX_SHARED_GRANTS = 100;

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
  _userGroupIds: Id<"finance_groups">[],
): Promise<Id<"finance_accounts">[]> {
  const [ownedRows, grantRows] = await Promise.all([
    ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_domain", (q) =>
        q.eq("granteeId", userId).eq("root.domainId", FINANCE_SHARE_DOMAIN_ID),
      )
      .take(MAX_SHARED_GRANTS),
  ]);

  const ids = new Set<Id<"finance_accounts">>();
  for (const account of ownedRows) {
    ids.add(account._id);
  }
  for (const grant of grantRows) {
    if (!grant.isActive || grant.revokedAt) continue;
    if (grant.root.entityType !== "account") continue;
    ids.add(grant.root.entityId as Id<"finance_accounts">);
  }
  return Array.from(ids);
}

/**
 * Returns the set of category IDs the user can see. Composed of:
 *  - categories owned by the user
 *  - categories reachable through any group the user belongs to
 *  - categories used by transactions on any visible account
 *    (the "grantee-created category on a shared account" case)
 *
 * The third derivation is the one that makes the owner side symmetric
 * with the grantee side. The grantee side gets categories via
 * `loadSharedFinanceSnapshots` (which surfaces categories the owner
 * created and used on the shared account). The owner side gets
 * categories via this helper (which surfaces categories the grantee
 * created and used on the shared account). Both are derivations from
 * the visible-account set, with no domain-specific business rules.
 */
export async function loadUserVisibleCategoryIds(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): Promise<Id<"finance_categories">[]> {
  const [visibleAccountIds, ownedRows, groupedRows] = await Promise.all([
    loadUserVisibleAccountIds(ctx, userId, userGroupIds),
    ctx.db
      .query("finance_categories")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_categories")
          .withIndex("by_groupId_isDeleted", (q) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  const ids = new Set<Id<"finance_categories">>();
  for (const c of ownedRows) ids.add(c._id);
  for (const rows of groupedRows) for (const c of rows) ids.add(c._id);

  const txRows = await collectTransactionsOnVisibleAccounts(
    ctx,
    userId,
    visibleAccountIds,
  );
  for (const tx of txRows) {
    if (tx.categoryId) ids.add(tx.categoryId);
  }

  return Array.from(ids);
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
  userGroupIds: Id<"finance_groups">[],
): Promise<Id<"finance_stores">[]> {
  const [visibleAccountIds, ownedRows, groupedRows] = await Promise.all([
    loadUserVisibleAccountIds(ctx, userId, userGroupIds),
    ctx.db
      .query("finance_stores")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_stores")
          .withIndex("by_groupId_isDeleted", (q) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  const ids = new Set<Id<"finance_stores">>();
  for (const s of ownedRows) ids.add(s._id);
  for (const rows of groupedRows) for (const s of rows) ids.add(s._id);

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
    if (account.groupId) {
      queries.push(
        ctx.db
          .query("finance_transactions")
          .withIndex("by_group_account_time", (q) =>
            q.eq("groupId", account.groupId!).eq("accountId", account._id),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
      );
    }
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
