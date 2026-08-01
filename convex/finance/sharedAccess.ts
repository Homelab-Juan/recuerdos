import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { listGrantsForGrantee } from "../shared/sharing/grants";
import { warnIfTruncated } from "../shared/log";
import { FINANCE_DOMAIN, type FinanceResourceType } from "./access";
import type { ScopeArgs } from "./scope";

// ── Grantee-side shared snapshots (bridge) ────────────────────────────
//
// Re-implements the shared-entity snapshots consumers rely on, sourced
// from the new flat `share_grants` table instead of the old traversal
// engine. Owner + grantee read transactions through the unified
// account-id loaders (transactionHelpers), so snapshots intentionally
// carry NO transactions — including them here would double-count money
// in the budget/dashboard aggregations. Snapshots only carry entity
// docs (accounts, categories, stores, loans, recurring, budget rules,
// goals, budgets) that other reads don't already surface.

const MAX_ROWS = 300;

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

function isSharedMode(scopeArgs: ScopeArgs): boolean {
  // "personal" = owned only, no shared data. Everything else surfaces
  // shared entities.
  return scopeArgs.scope !== "personal";
}

async function loadFinanceGrantsByType(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  resourceType: FinanceResourceType,
  existingGrants?: Doc<"share_grants">[],
): Promise<Doc<"share_grants">[]> {
  const grants = existingGrants ?? await listGrantsForGrantee(ctx, requesterId, FINANCE_DOMAIN);
  const seen = new Set<string>();
  const result: Doc<"share_grants">[] = [];
  for (const grant of grants) {
    if (grant.resourceType !== resourceType) continue;
    const key = `${grant.ownerId}:${grant.resourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(grant);
  }
  return result;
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
): Promise<{ budgetRules: Doc<"finance_budget_rules">[]; goals: Doc<"finance_goals">[] }> {
  const rules: Doc<"finance_budget_rules">[] = [];
  const seenRule = new Set<string>();
  for (const categoryId of new Set(categoryIds)) {
    const rows = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_user_category", (q) =>
        q.eq("userId", ownerId).eq("categoryId", categoryId),
      )
      .take(MAX_ROWS);
    warnIfTruncated({
      limit: MAX_ROWS,
      rowsLength: rows.length,
      event: "sharedAccess_budgetRules_truncated",
      context: { ownerId, categoryId },
    });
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
    if (goal ) goals.push(goal);
  }
  return goals;
}

/** All non-deleted budget rules + goals for an owner (used for account-root grants). */
async function loadAllRulesAndGoalsForOwner(
  ctx: QueryCtx,
  ownerId: Id<"users">,
): Promise<{ budgetRules: Doc<"finance_budget_rules">[]; goals: Doc<"finance_goals">[] }> {
  const allCategories = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId", (q) => q.eq("userId", ownerId),
    )
    .take(MAX_ROWS);
  warnIfTruncated({
    limit: MAX_ROWS,
    rowsLength: allCategories.length,
    event: "sharedAccess_ownerCategories_truncated",
    context: { ownerId },
  });
  const categoryIds = new Set(allCategories.map((c) => c._id));
  return loadRulesAndGoalsForCategories(ctx, ownerId, categoryIds);
}

async function buildAccountSnapshot(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  account: Doc<"finance_accounts">,
): Promise<SharedFinanceSnapshot> {
  const snapshot = emptySnapshot(ownerId);
  snapshot.account = account;

  const [txns, loans, recurring, { budgetRules, goals }] = await Promise.all([
    ctx.db
      .query("finance_transactions")
      .withIndex("by_account_day", (q) => q.eq("accountId", account._id))
      .take(MAX_ROWS),
    ctx.db
      .query("finance_loans")
      .withIndex("by_accountId", (q) => q.eq("accountId", account._id))
      .take(MAX_ROWS),
    ctx.db
      .query("finance_recurring")
      .withIndex("by_userId_accountId", (q) =>
        q.eq("userId", account.userId).eq("accountId", account._id),
      )
      .take(MAX_ROWS),
    loadAllRulesAndGoalsForOwner(ctx, account.userId),
  ]);

  // Finding #9 / Phase 2d Fix 2: `.take(MAX_ROWS)` returns exactly MAX_ROWS
  // rows when the real dataset is larger — silent truncation. Log counts so a
  // grantee's incomplete shared snapshot is visible in production logs.
  warnIfTruncated({
    limit: MAX_ROWS,
    rowsLength: txns.length,
    event: "sharedAccess_accountTransactions_truncated",
    context: { ownerId, accountId: account._id },
  });
  warnIfTruncated({
    limit: MAX_ROWS,
    rowsLength: loans.length,
    event: "sharedAccess_accountLoans_truncated",
    context: { ownerId, accountId: account._id },
  });
  warnIfTruncated({
    limit: MAX_ROWS,
    rowsLength: recurring.length,
    event: "sharedAccess_accountRecurring_truncated",
    context: { ownerId, accountId: account._id },
  });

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

async function loadCategoryWithDescendants(
  ctx: QueryCtx,
  category: Doc<"finance_categories">,
): Promise<Doc<"finance_categories">[]> {
  const all = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId", (q) => q.eq("userId", category.userId),
    )
    .take(MAX_ROWS);
  warnIfTruncated({
    limit: MAX_ROWS,
    rowsLength: all.length,
    event: "sharedAccess_categoryTree_truncated",
    context: { userId: category.userId, categoryId: category._id },
  });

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
 * Full shared snapshots for the requester: one entry per shared root
 * (account / category / store / budget), grouped nowhere — consumers use
 * `collectSharedDocs` to dedupe across them.
 */
export async function loadSharedFinanceSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
): Promise<SharedFinanceSnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = existingGrants ?? await listGrantsForGrantee(ctx, requesterId, FINANCE_DOMAIN);
  const snapshots: SharedFinanceSnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    const resourceType = grant.resourceType as FinanceResourceType;
    const rootKey = `${grant.ownerId}:${resourceType}:${grant.resourceId}`;
    if (seenRoots.has(rootKey)) continue;
    seenRoots.add(rootKey);

    if (resourceType === "account") {
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (!account || account.userId !== grant.ownerId) continue;
      snapshots.push(await buildAccountSnapshot(ctx, grant.ownerId, account));
      continue;
    }

    if (resourceType === "category") {
      const category = await ctx.db.get(grant.resourceId as Id<"finance_categories">);
      if (!category || category.userId !== grant.ownerId) continue;
      const categories = await loadCategoryWithDescendants(ctx, category);
      const { budgetRules, goals } = await loadRulesAndGoalsForCategories(
        ctx,
        grant.ownerId,
        categories.map((c) => c._id),
      );
      const snapshot = emptySnapshot(grant.ownerId);
      snapshot.categories = categories;
      snapshot.budgetRules = budgetRules;
      snapshot.goals = goals;
      snapshots.push(snapshot);
      continue;
    }

    if (resourceType === "store") {
      const store = await ctx.db.get(grant.resourceId as Id<"finance_stores">);
      if (!store || store.userId !== grant.ownerId) continue;
      const snapshot = emptySnapshot(grant.ownerId);
      snapshot.stores = [store];
      snapshots.push(snapshot);
      continue;
    }

    if (resourceType === "budget") {
      const budget = await ctx.db.get(grant.resourceId as Id<"finance_budgets">);
      if (!budget || budget.userId !== grant.ownerId) continue;
      const rules = await ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budget._id))
        .take(MAX_ROWS);
      warnIfTruncated({
        limit: MAX_ROWS,
        rowsLength: rules.length,
        event: "sharedAccess_budgetGrantRules_truncated",
        context: { ownerId: grant.ownerId, budgetId: budget._id },
      });
      const activeRules = rules;
      const goals = await loadGoalsForRules(ctx, activeRules);
      const snapshot = emptySnapshot(grant.ownerId);
      snapshot.budgets = [budget];
      snapshot.budgetRules = activeRules;
      snapshot.goals = goals;
      snapshots.push(snapshot);
      continue;
    }
  }

  return snapshots;
}

/** Category-root shared snapshots (category + descendants). */
export async function loadSharedCategorySnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
): Promise<SharedCategorySnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = await loadFinanceGrantsByType(ctx, requesterId, "category", existingGrants);
  const snapshots: SharedCategorySnapshot[] = [];
  for (const grant of grants) {
    const category = await ctx.db.get(grant.resourceId as Id<"finance_categories">);
    if (!category || category.userId !== grant.ownerId) continue;
    const categories = await loadCategoryWithDescendants(ctx, category);
    snapshots.push({ ownerId: grant.ownerId, categories });
  }
  return snapshots;
}

/** Store-root shared snapshots. */
export async function loadSharedStoreSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
): Promise<SharedStoreSnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = await loadFinanceGrantsByType(ctx, requesterId, "store", existingGrants);
  const snapshots: SharedStoreSnapshot[] = [];
  for (const grant of grants) {
    const store = await ctx.db.get(grant.resourceId as Id<"finance_stores">);
    if (!store || store.userId !== grant.ownerId) continue;
    snapshots.push({ ownerId: grant.ownerId, store });
  }
  return snapshots;
}

/**
 * Dedupe docs reachable through multiple snapshots by `_id`, preserving
 * first-seen order. Mirrors the old helper so per-occurrence accumulators
 * don't multiply a doc by the number of grants that reach it.
 */
export function collectSharedDocs<T extends { _id: string }>(
  snapshots: readonly SharedFinanceSnapshot[],
  selector: (snapshot: SharedFinanceSnapshot) => readonly T[],
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const snapshot of snapshots) {
    for (const doc of selector(snapshot)) {
      if (seen.has(doc._id)) continue;
      seen.add(doc._id);
      result.push(doc);
    }
  }
  return result;
}
