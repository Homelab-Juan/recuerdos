import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { collectAllPaginated } from "../shared/paginate";
import type { FinanceResourceType } from "./access";

// ── Shared-root snapshot builders (bridge) ─────────────────────────────
//
// Builds the complete shared snapshot for ONE finance root (account /
// category / store / budget). `loadSharedFinanceSnapshots` (sharedAccess.ts)
// orchestrates grants → roots; this module owns the per-root build so the
// sync pull path can memoize each distinct root exactly once per
// getChangesSinceImpl invocation.
//
// Owner + grantee read transactions through the unified account-id loaders
// (transactionHelpers), so snapshots intentionally carry NO transactions —
// including them here would double-count money in the budget/dashboard
// aggregations. Snapshots only carry entity docs (accounts, categories,
// stores, loans, recurring, budget rules, goals, budgets) that other reads
// don't already surface.

export type SharedFinanceSnapshot = {
  ownerId: Id<"users">;
  account: Doc<"finance_accounts"> | null;
  transactions: Doc<"finance_transactions">[];
  categories: Doc<"finance_categories">[];
  loans: Doc<"finance_loans">[];
  recurring: Doc<"finance_recurring">[];
  budgetRules: Doc<"finance_budget_rules">[];
  goals: Doc<"finance_goals">[];
  stores: Doc<"finance_stores">[];
  budgets: Doc<"finance_budgets">[];
};

export type SharedCategorySnapshot = {
  ownerId: Id<"users">;
  categories: Doc<"finance_categories">[];
};

export type SharedStoreSnapshot = {
  ownerId: Id<"users">;
  store: Doc<"finance_stores">;
};

/**
 * Invocation-scoped memoization store for shared-root snapshots, keyed by
 * `${ownerId}:${resourceType}:${resourceId}`. Created fresh inside a single
 * getChangesSinceImpl call so it can never leak grants or snapshots between
 * query invocations (Convex query snapshots must stay transactionally fresh).
 */
export type SharedSnapshotCache = Map<string, SharedFinanceSnapshot>;

export type SharedSnapshotLoadOptions = {
  /** Sync pulls must avoid opening multiple Convex pagination cursors. */
  paginate?: boolean;
};

async function loadAllRows<T extends { _id: string }>(
  ctx: QueryCtx,
  tableName: string,
  index: string,
  indexRange: (q: any) => any,
  options?: SharedSnapshotLoadOptions,
): Promise<T[]> {
  if (options?.paginate === false) {
    return await (ctx.db.query(tableName as any) as any)
      .withIndex(index, indexRange)
      .collect() as T[];
  }
  return collectAllPaginated<T>(ctx, tableName as any, index, indexRange);
}

function emptySnapshot(ownerId: Id<"users">): SharedFinanceSnapshot {
  return {
    ownerId,
    account: null,
    transactions: [],
    categories: [],
    loans: [],
    recurring: [],
    budgetRules: [],
    goals: [],
    stores: [],
    budgets: [],
  };
}

/**
 * Expand a set of category ids with every ancestor reachable via
 * `parentIds` (the path up to the root). Categories are shared by
 * "whoever is in use": a transaction/recurring/rule references a leaf,
 * but the grantee needs the full parent chain too — otherwise a
 * container parent (e.g. "Calderon") is missing locally and the budget
 * bubble/list can't surface it. Walks via `ctx.db.get` so the closure
 * is correct even when the chain spans multiple owners.
 */
export async function expandCategoryAncestors(
  ctx: QueryCtx,
  categoryIds: Iterable<Id<"finance_categories">>,
): Promise<Set<Id<"finance_categories">>> {
  const result = new Set<Id<"finance_categories">>();
  const stack: Id<"finance_categories">[] = [];
  for (const id of categoryIds) stack.push(id);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    const cat = await ctx.db.get(id as Id<"finance_categories">);
    if (!cat) continue;
    for (const parentId of cat.parentIds ?? []) {
      if (!result.has(parentId)) stack.push(parentId);
    }
  }
  return result;
}

/** Budget rules on the given categories (owned by `ownerId`), plus goals. */
async function loadRulesAndGoalsForCategories(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  categoryIds: Iterable<Id<"finance_categories">>,
  options?: SharedSnapshotLoadOptions,
): Promise<{ budgetRules: Doc<"finance_budget_rules">[]; goals: Doc<"finance_goals">[] }> {
  const rules: Doc<"finance_budget_rules">[] = [];
  const seenRule = new Set<string>();
  for (const categoryId of new Set(categoryIds)) {
    const rows = await loadAllRows<Doc<"finance_budget_rules">>(
      ctx,
      "finance_budget_rules",
      "by_user_category",
      (q) => q.eq("userId", ownerId).eq("categoryId", categoryId),
      options,
    );
    for (const rule of rows) {
      if (seenRule.has(rule._id)) continue;
      seenRule.add(rule._id);
      rules.push(rule);
    }
  }
  const goals = await loadGoalsForRules(ctx, rules);
  return { budgetRules: rules, goals };
}

async function loadGoalsForRules(
  ctx: QueryCtx,
  rules: readonly Doc<"finance_budget_rules">[],
): Promise<Doc<"finance_goals">[]> {
  const goalIds = new Set<Id<"finance_goals">>();
  for (const rule of rules) {
    if (rule.goalId) goalIds.add(rule.goalId);
  }
  const goals: Doc<"finance_goals">[] = [];
  for (const goalId of goalIds) {
    const goal = await ctx.db.get(goalId);
    if (goal) goals.push(goal);
  }
  return goals;
}

/** All non-deleted budget rules + goals for an owner (used for account-root grants). */
async function loadAllRulesAndGoalsForOwner(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  options?: SharedSnapshotLoadOptions,
): Promise<{ budgetRules: Doc<"finance_budget_rules">[]; goals: Doc<"finance_goals">[] }> {
  const allCategories = await loadAllRows<Doc<"finance_categories">>(
    ctx,
    "finance_categories",
    "by_userId",
    (q) => q.eq("userId", ownerId),
    options,
  );
  const categoryIds = new Set(allCategories.map((c) => c._id));
  return loadRulesAndGoalsForCategories(ctx, ownerId, categoryIds, options);
}

/**
 * Complete snapshot of one account-root grant. The UNMEMOIZED builder —
 * the sync pull path memoizes this via `buildSharedSnapshotRoot` + a
 * `SharedSnapshotCache`, while sharedAccess.ts's other callers (accounts,
 * categories queries) build fresh snapshots without a cache.
 */
export async function buildAccountSnapshot(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  account: Doc<"finance_accounts">,
  options?: SharedSnapshotLoadOptions,
): Promise<SharedFinanceSnapshot> {
  const snapshot = emptySnapshot(ownerId);
  snapshot.account = account;

  const [txns, loans, recurring, { budgetRules, goals }] = await Promise.all([
    loadAllRows<Doc<"finance_transactions">>(
      ctx,
      "finance_transactions",
      "by_account_day",
      (q) => q.eq("accountId", account._id),
      options,
    ),
    loadAllRows<Doc<"finance_loans">>(
      ctx,
      "finance_loans",
      "by_accountId",
      (q) => q.eq("accountId", account._id),
      options,
    ),
    loadAllRows<Doc<"finance_recurring">>(
      ctx,
      "finance_recurring",
      "by_userId_accountId",
      (q) => q.eq("userId", account.userId).eq("accountId", account._id),
      options,
    ),
    loadAllRulesAndGoalsForOwner(ctx, account.userId, options),
  ]);

  const categoryIds = new Set<Id<"finance_categories">>();
  const storeIds = new Set<Id<"finance_stores">>();

  for (const tx of txns) {
    if (tx.categoryId) categoryIds.add(tx.categoryId);
    if (tx.storeId) storeIds.add(tx.storeId);
  }
  for (const r of recurring) {
    if (r.categoryId) categoryIds.add(r.categoryId);
  }
  for (const rule of budgetRules) {
    if (rule.categoryId) categoryIds.add(rule.categoryId);
  }
  for (const goal of goals) {
    if (goal.categoryId) categoryIds.add(goal.categoryId);
  }

  // Expand with ancestors so container parents (e.g. "Calderon") that
  // are only referenced via a child's `parentIds` still reach the
  // grantee — the budget bubble/list needs the full tree path.
  const expandedCategoryIds = await expandCategoryAncestors(ctx, categoryIds);

  const [categories, stores] = await Promise.all([
    Promise.all(Array.from(expandedCategoryIds).map((id) => ctx.db.get(id))),
    Promise.all(Array.from(storeIds).map((id) => ctx.db.get(id))),
  ]);

  snapshot.categories = categories.filter(
    (c): c is Doc<"finance_categories"> => c !== null,
  );
  snapshot.stores = stores.filter(
    (s): s is Doc<"finance_stores"> => s !== null,
  );
  snapshot.loans = loans;
  snapshot.recurring = recurring;
  snapshot.budgetRules = budgetRules;
  snapshot.goals = goals;

  return snapshot;
}

export async function loadCategoryWithDescendants(
  ctx: QueryCtx,
  category: Doc<"finance_categories">,
  options?: SharedSnapshotLoadOptions,
): Promise<Doc<"finance_categories">[]> {
  const all = await loadAllRows<Doc<"finance_categories">>(
    ctx,
    "finance_categories",
    "by_userId",
    (q) => q.eq("userId", category.userId),
    options,
  );

  const byId = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
  for (const cat of all) byId.set(cat._id, cat);

  // Ancestors of the granted category (path up to the root), so a
  // category grant on a child also exposes its parent chain.
  const result: Doc<"finance_categories">[] = [];
  const ids = new Set<Id<"finance_categories">>();
  const walkUp = (id: Id<"finance_categories">) => {
    if (ids.has(id)) return;
    ids.add(id);
    const cat = byId.get(id);
    if (!cat) return;
    result.push(cat);
    for (const parentId of cat.parentIds ?? []) walkUp(parentId);
  };
  walkUp(category._id);

  const queue: Id<"finance_categories">[] = [category._id];
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    for (const child of all) {
      if (!child.parentIds?.includes(parentId)) continue;
      if (ids.has(child._id)) continue;
      ids.add(child._id);
      result.push(child);
      queue.push(child._id);
    }
  }
  return result;
}

/**
 * Build the complete snapshot for one distinct shared root, or `null` when
 * the resource is missing or not actually owned by `ownerId`. This is the
 * "root loader" the sync pull path memoizes: each distinct
 * `(ownerId, resourceType, resourceId)` is built at most once per
 * getChangesSinceImpl invocation via a `SharedSnapshotCache`.
 */
export async function buildSharedSnapshotRoot(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  resourceType: FinanceResourceType,
  resourceId: string,
  options?: SharedSnapshotLoadOptions,
): Promise<SharedFinanceSnapshot | null> {
  if (resourceType === "account") {
    const account = await ctx.db.get(resourceId as Id<"finance_accounts">);
    if (!account || account.userId !== ownerId) return null;
    return buildAccountSnapshot(ctx, ownerId, account, options);
  }

  if (resourceType === "category") {
    const category = await ctx.db.get(resourceId as Id<"finance_categories">);
    if (!category || category.userId !== ownerId) return null;
    const categories = await loadCategoryWithDescendants(ctx, category, options);
    const { budgetRules, goals } = await loadRulesAndGoalsForCategories(
      ctx,
      ownerId,
      categories.map((c) => c._id),
      options,
    );
    const snapshot = emptySnapshot(ownerId);
    snapshot.categories = categories;
    snapshot.budgetRules = budgetRules;
    snapshot.goals = goals;
    return snapshot;
  }

  if (resourceType === "store") {
    const store = await ctx.db.get(resourceId as Id<"finance_stores">);
    if (!store || store.userId !== ownerId) return null;
    const snapshot = emptySnapshot(ownerId);
    snapshot.stores = [store];
    return snapshot;
  }

  if (resourceType === "budget") {
    const budget = await ctx.db.get(resourceId as Id<"finance_budgets">);
    if (!budget || budget.userId !== ownerId) return null;
    const rules = await loadAllRows<Doc<"finance_budget_rules">>(
      ctx,
      "finance_budget_rules",
      "by_budget",
      (q) => q.eq("budgetId", budget._id),
      options,
    );
    const goals = await loadGoalsForRules(ctx, rules);
    const snapshot = emptySnapshot(ownerId);
    snapshot.budgets = [budget];
    snapshot.budgetRules = rules;
    snapshot.goals = goals;
    return snapshot;
  }

  return null;
}
