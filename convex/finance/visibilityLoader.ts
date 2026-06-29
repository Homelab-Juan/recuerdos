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
import { FINANCE_SHARE_CATEGORY_ENTITY_TYPE, FINANCE_SHARE_DOMAIN_ID } from "./shareTraversal";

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
  _userGroupIds: Id<"finance_groups">[],
): Promise<Id<"finance_budgets">[]> {
  const [ownedRows, grantRows] = await Promise.all([
    ctx.db
      .query("finance_budgets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_domain", (q) =>
        q.eq("granteeId", userId).eq("root.domainId", FINANCE_SHARE_DOMAIN_ID),
      )
      .take(MAX_SHARED_GRANTS),
  ]);

  const ids = new Set<Id<"finance_budgets">>();
  for (const budget of ownedRows) {
    if (budget.isDeleted) continue;
    ids.add(budget._id);
  }
  for (const grant of grantRows) {
    if (!grant.isActive || grant.revokedAt) continue;
    if (grant.root.entityType !== "budget") continue;
    ids.add(grant.root.entityId as Id<"finance_budgets">);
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
  userGroupIds: Id<"finance_groups">[],
): Promise<Doc<"finance_recurring">[]> {
  const [visibleAccountIds, ownedRows, groupedRows] = await Promise.all([
    loadUserVisibleAccountIds(ctx, userId, userGroupIds),
    ctx.db
      .query("finance_recurring")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_recurring")
          .withIndex("by_groupId_isDeleted", (q) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  const seen = new Set<Id<"finance_recurring">>();
  const result: Doc<"finance_recurring">[] = [];

  for (const r of ownedRows) {
    if (!seen.has(r._id)) {
      seen.add(r._id);
      result.push(r);
    }
  }
  for (const rows of groupedRows) {
    for (const r of rows) {
      if (!seen.has(r._id)) {
        seen.add(r._id);
        result.push(r);
      }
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

  // Fetch the account details once. The two entity types below
  // route by account.userId / account.groupId for the indexed
  // lookup (see comment on `collectTransactionsOnVisibleAccounts`).
  const validAccounts: Doc<"finance_accounts">[] = [];
  let txRows: Doc<"finance_transactions">[] = [];
  let recurringRows: Doc<"finance_recurring">[] = [];

  if (visibleAccountIds.length > 0) {
    const accountRows = await Promise.all(
      visibleAccountIds.map((id) => ctx.db.get(id)),
    );
    for (const a of accountRows) {
      if (a && !a.isDeleted) validAccounts.push(a);
    }

    // Two parallel scans: transactions and recurrings. Each scan
    // yields categoryIds attached to the entity. Loans do not have
    // a `categoryId` field — the category lives on the loan's
    // associated recurring, so the recurring scan covers both
    // cases. Budget rules and goals are NOT included here — they
    // have their own engine-level derivation (loadActiveRules /
    // loadActiveGoals look up rules/goals by the visible-category
    // set after this function returns). Including them here would
    // create a cycle (rules keyed by categoryId; visible set keyed
    // by what entities exist).
    const [txResult, recurringResult] = await Promise.all([
      collectTransactionsOnVisibleAccounts(ctx, userId, visibleAccountIds),
      collectRecurringsOnVisibleAccounts(ctx, validAccounts),
    ]);
    txRows = txResult;
    recurringRows = recurringResult;

    for (const tx of txRows) {
      if (tx.categoryId) ids.add(tx.categoryId);
    }
    for (const r of recurringRows) {
      if (r.categoryId) ids.add(r.categoryId);
    }
  }

  // Collect all userIds from loaded categories so descendant
  // expansion can load categories across all relevant users
  // (not just the querying user). This is needed because a
  // grantee may create subcategories under a shared parent,
  // and the parent owner must see those children.
  const allUserIds = new Set<Id<"users">>([userId]);
  for (const c of ownedRows) if (c.userId) allUserIds.add(c.userId);
  for (const rows of groupedRows) for (const c of rows) if (c.userId) allUserIds.add(c.userId);
  for (const tx of txRows) {
    if (!tx.categoryId) continue;
    const cat = await ctx.db.get(tx.categoryId);
    if (cat?.userId) allUserIds.add(cat.userId);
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
  // grantees under shared parents. Query both as grantee
  // (user received access) and as granter (user shared access),
  // so we cover userIds in both directions.
  const grantsByGrantee = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_domain", (q) =>
      q.eq("granteeId", userId).eq("root.domainId", FINANCE_SHARE_DOMAIN_ID),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  const grantsByGranter = await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q) => q.eq("granterId", userId))
    .take(MAX_SCOPED_QUERY_ROWS);
  const allGrants = [...grantsByGrantee, ...grantsByGranter];
  for (const g of allGrants) {
    if (!g.isActive || g.revokedAt) continue;
    if (g.root.entityType !== FINANCE_SHARE_CATEGORY_ENTITY_TYPE) continue;
    // Include both the granter (who shared) and the grantee
    // (who received access) — either may have subcategories
    // under the shared parent that the querying user should see.
    if (g.granterId) allUserIds.add(g.granterId);
    if (g.granteeId) allUserIds.add(g.granteeId);
  }

  // Walk up the parent chain. The user can see a category
  // (because it's used on a visible account) only if its parent
  // (if any) is also visible — otherwise the categories view
  // shows an orphan leaf with no parent row. The dev-DB scenario
  // is the canonical case: the owner of a shared account sees
  // B's "Gasolina" / "Prestamo coche" (children of "Coche") and
  // "Alquiler Cuenca" / "Hipoteca Cuenca" (children of
  // "Calderon"). Without the parent walk, the owner sees the
  // leaves but not the parents, and the categories view renders
  // them as orphan rows with no subcategory context.
  //
  // Bounded by the depth of the category tree (typically 1-3
  // levels). Cycles and missing parents are defensively guarded.
  await expandWithAncestors(ctx, ids);

  // Walk down to include children of visible categories. When
  // a user creates a subcategory under a category owned by
  // another user (who has shared it), the parent owner needs
  // to see the new child. Without this, the child (owned by
  // the other user) is invisible to the parent owner: it won't
  // appear in the parent owner's personal query (different
  // userId), and there's no grant on the child itself.
  //
  // Categories are loaded from all known userIds (the querying
  // user, group members, account owners, and categories from
  // transactions/recurrings) so that children owned by any of
  // those users are discoverable.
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
