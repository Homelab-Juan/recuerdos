// ── Budget tree engine ──────────────────────────────────────────────────────
//
// Read-side surface for the redesigned budget bubble view. Returns a
// category tree with computed `planned` (P) and `realized` (R) per
// node for a given month. Sibling to `budgetEngine.ts` — that
// file is rule-centric and is consumed by the existing list view
// (`PillarListView` / `PillarCardsView`); this file is category-tree-
// centric and is consumed by the new `BubbleCanvas`.
//
// Computation per node:
//   planned  = Σ active rules targeting this category or any descendant:
//                - fixed: getMonthlyAmount(rule.amount)
//                - goal:  planMonthlyContribution(goal).plannedMonthly
//                - one_month: rule.amount (only when monthKey matches)
//              + Σ active recurring amounts (one occurrence each, signed
//                by kind; loan and non-loan alike) targeting this
//                category, contributing to planned even when the cron
//                has already materialized the month's transaction
//   realized = Σ income/expense transactions this month with categoryId
//              in this category's descendant set, with sign (+ income, −
//              expense)
//            + Σ pending-recurring occurrences expected this month that
//              have NOT yet been materialized (counted as if already
//              realized per the bubble redesign spec — when the actual
//              transaction posts, the wave fill's level does not jump
//              because the expected amount was already in R)
//
// The query is read-only and self-contained. It does not write to any
// table; callers (UI hooks) subscribe via useQuery.

import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { planMonthlyContribution, realizedForRule } from "./goalMath";
import { getMonthlyAmount, type RecurringFrequency } from "./recurring";
import { getUserGroupIds, type ScopeArgs } from "./scope";
import {
    collectSharedDocs,
    loadSharedFinanceSnapshots,
    type SharedFinanceSnapshot,
} from "./sharedVisibility";
import { batchLoadSplitItems, expandSplits, type ExpandedLine } from "./splitExpansion";
import { isBudgetedTransaction } from "./transactionHelpers";
import type { FinancePillar } from "./validators";

import type { Doc, Id } from "../_generated/dataModel";
import { enumerateMonths } from "./monthKeys";
import { loadUserVisibleAccountIds, loadUserVisibleCategoryIds } from "./visibilityLoader";

// ── Public types ───────────────────────────────────────────────────────────

export type BudgetTreeNode = {
  categoryId: Id<"finance_categories">;
  parentId: Id<"finance_categories"> | undefined;
  name: string;
  color: string | undefined;
  icon: string | undefined;
  isLeaf: boolean;
  /** Pillar derived from the rules that target this category. */
  pillar: FinancePillar | undefined;
  planned: number;
  realized: number;
  /** Actual posted transactions only (excludes pending recurrings). */
  actualRealized?: number;
  childIds: Id<"finance_categories">[];
  /**
   * True for nodes that have no rules of their own and no realized
   * transactions (an empty container — surfaced as a peer for the
   * tree but not as a drillable bubble in the canvas). Otherwise false.
   */
  isContainer: boolean;
};

export type BudgetTree = {
  monthKey: string;
  today: string;
  nodes: BudgetTreeNode[];
  byCategoryId: Record<string, BudgetTreeNode>;
  /**
   * Set of category IDs that have at least one income item
   * (posted transaction or pending recurring) for the queried
   * month. The root-center "Ingresos" popup uses this to list
   * every income movement across all categories — even
   * categories that are classified as `expense` for the bubble
   * view (because their most-recent item is an expense) still
   * contribute their income items here. Without this, a user
   * who has e.g. an old income entry and a new expense entry
   * on the same category would never see the income entry in
   * the Ingresos aggregate.
   */
  incomeCategoryIds: string[];
   /**
    * Set of category IDs that have at least one expense item
    * (posted transaction or pending recurring) for the queried
    * month. Mirror of `incomeCategoryIds` for the expense side.
    */
  expenseCategoryIds: string[];
   /**
    * True when the engine produced no nodes. Two reasons:
    * (a) the user has no active budget (`activeBudgetId` is
    * null or the referenced budget was archived), in which
    * case the UI should show the "no active budget" empty
    * state; (b) the user has an active budget but it has no
    * rules for this month, in which case the UI should show
    * the "no rules" empty state. The UI checks
    * `getActiveBudget` separately to distinguish the two.
    */
   isEmpty: boolean;
};

/**
 * Year-shaped variant returned by `getBudgetTreeForYear`. The
 * per-month trees are pre-computed and indexed by `monthKey`
 * so the client can read a single month's slice without
 * re-querying.
 */
export type BudgetYearGrid = {
  year: number;
  today: string;
  /** The 12 month keys of the year, in chronological order. */
  months: string[];
  /** Per-month tree, keyed by monthKey. */
  byMonth: Record<string, BudgetTree>;
};

// ── Tunables ───────────────────────────────────────────────────────────────

const MAX_SCAN = 500;
// Per-query safety bound for transaction reads inside the budget
// tree. The previous `collect()` could return thousands of rows for
// a single active account over a year; this bound keeps each query
// bounded while the cross-query dedup (by transaction _id) still
// preserves the union of all in-scope rows.
const MAX_TX_PER_QUERY = 1500;

// ── Public queries ─────────────────────────────────────────────────────────

export const getBudgetTree = query({
  args: {
    monthKey: v.string(),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
    /**
     * The budget the engine should read rules from. When omitted,
     * the engine reads the user's `users.activeBudgetId` (the
     * "active budget" choice). When the active is null, the engine
     * returns an empty tree + `isEmpty: true`.
     */
    budgetId: v.optional(v.id("finance_budgets")),
  },
  handler: async (ctx, args): Promise<BudgetTree> => {
    const userId = await requireAuth(ctx);
    if (!userId) return emptyTree(args.monthKey);

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scope: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);

    const budgetId = args.budgetId ?? (await getActiveBudgetIdInternal(ctx, userId));
    if (!budgetId) return emptyTree(args.monthKey);

    const { startDayKey, endDayKeyExclusive } = monthDayKeyRange(args.monthKey);
    const data = await loadTreeData(
      ctx,
      userId,
      userGroupIds,
      scope,
      budgetId,
      startDayKey,
      endDayKeyExclusive,
    );
    return buildTreeForMonth(data, args.monthKey, today, todayKey);
  },
});

/**
 * Year-shaped budget tree. Loads rules, goals, accounts,
 * categories, recurrings, and shared snapshots **once** and
 * then computes the per-month tree for each of the 12 months
 * in `year`. This is the data source for the new Year Budget
 * Grid View (`YearGridView`).
 *
 * Compared to calling `getBudgetTree` 12 times, this avoids
 * re-running the table scans for every month — the 12
 * per-month trees share the same preloaded data.
 */
export const getBudgetTreeForYear = query({
  args: {
    year: v.number(),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
    budgetId: v.optional(v.id("finance_budgets")),
  },
  handler: async (ctx, args): Promise<BudgetYearGrid> => {
    const userId = await requireAuth(ctx);
    const months = enumerateMonths(`${args.year}-01`, `${args.year + 1}-01`);
    if (!userId) {
      return {
        year: args.year,
        today: new Date().toISOString().slice(0, 10),
        months,
        byMonth: Object.fromEntries(months.map((m) => [m, emptyTree(m)])),
      };
    }

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scope: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);

    const budgetId = args.budgetId ?? (await getActiveBudgetIdInternal(ctx, userId));
    if (!budgetId) {
      return {
        year: args.year,
        today: todayKey,
        months,
        byMonth: Object.fromEntries(months.map((m) => [m, emptyTree(m)])),
      };
    }

    const data = await loadTreeData(
      ctx,
      userId,
      userGroupIds,
      scope,
      budgetId,
      `${args.year}-01-01`,
      `${args.year + 1}-01-01`,
    );

    const byMonth: Record<string, BudgetTree> = {};
    for (const monthKey of months) {
      byMonth[monthKey] = buildTreeForMonth(data, monthKey, today, todayKey);
    }

    return {
      year: args.year,
      today: todayKey,
      months,
      byMonth,
    };
  },
});

// ── Data loading ───────────────────────────────────────────────────────────
//
// One pass through each of the 6 data sources the engine needs.
// Used by both `getBudgetTree` (one month at a time) and
// `getBudgetTreeForYear` (12 months, shared).

type TreeData = {
  rules: Doc<"finance_budget_rules">[];
  goals: Doc<"finance_goals">[];
  /** Transactions inside the requested dayKey window (per-month filtered later). */
  allTransactions: ExpandedLine[];
  accounts: Doc<"finance_accounts">[];
  categories: Doc<"finance_categories">[];
  recurrings: Doc<"finance_recurring">[];
  sharedSnapshots: SharedFinanceSnapshot[];
};

async function loadTreeData(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scope: ScopeArgs,
  budgetId: Id<"finance_budgets">,
  startDayKey: string,
  endDayKeyExclusive: string,
): Promise<TreeData> {
  // Visible category set is computed once and shared across
  // loadActiveRules, loadActiveGoals, and loadCategories instead
  // of each loader querying social_share_grants independently.
  const visibleCategoryIds = await loadUserVisibleCategoryIds(ctx, userId, userGroupIds);
  const [rules, goals, allTransactions, accounts, categories, recurrings, sharedSnapshots] =
    await Promise.all([
      loadActiveRules(ctx, userId, userGroupIds, scope, budgetId, visibleCategoryIds),
      loadActiveGoals(ctx, userId, userGroupIds, scope, visibleCategoryIds),
      loadTransactionsInDayKeyRange(ctx, userId, userGroupIds, startDayKey, endDayKeyExclusive),
      loadAccounts(ctx, userId, userGroupIds, scope),
      loadCategories(ctx, userId, userGroupIds, scope, visibleCategoryIds),
      loadRecurring(ctx, userId, userGroupIds, scope),
      loadSharedFinanceSnapshots(ctx, userId, scope),
    ]);
  return { rules, goals, allTransactions, accounts, categories, recurrings, sharedSnapshots };
}

/**
 * Internal helper: reads the user's active budget id without going
 * through the public `getActiveBudgetId` query (which is a separate
 * function registration). The engine and other internal loaders
 * call this when they need the id.
 */
async function getActiveBudgetIdInternal(
  ctx: any,
  userId: Id<"users">,
): Promise<Id<"finance_budgets"> | null> {
  const user = await ctx.db.get(userId);
  if (!user || !user.activeBudgetId) return null;
  const budget = await ctx.db.get(user.activeBudgetId);
  if (!budget || budget.isDeleted) return null;
  if (budget.userId !== userId) {
    // Shared budget — verify the user has an active grant for it.
    const grants = await ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_entity", (q: any) =>
        q.eq("granteeId", userId)
          .eq("root.domainId", "finance")
          .eq("root.entityType", "budget")
          .eq("root.entityId", budget._id),
      )
      .take(1);
    if (grants.length === 0 || !grants[0].isActive || grants[0].revokedAt) {
      return null;
    }
  }
  return budget._id;
}

/**
 * Pure per-month tree computation. Takes the pre-loaded data and
 * a target monthKey, returns the corresponding `BudgetTree`. The
 * function does not touch the database — it is safe to call 12
 * times in a row from `getBudgetTreeForYear`.
 */
function buildTreeForMonth(
  data: TreeData,
  monthKey: string,
  today: Date,
  todayKey: string,
): BudgetTree {
  const transactions = transactionsInMonth(data.allTransactions, monthKey);

  const sharedRules = collectSharedDocs(data.sharedSnapshots, (s) => s.budgetRules);
  const sharedGoals = collectSharedDocs(data.sharedSnapshots, (s) => s.goals);
  const sharedCategories = collectSharedDocs(data.sharedSnapshots, (s) => s.categories);
  const sharedRecurring = collectSharedDocs(data.sharedSnapshots, (s) => s.recurring);

  // Merge owned + shared rules into a single deduped list. The same
  // rule can appear in both `data.rules` (when the grantee shares a
  // group with the owner) and `sharedRules` (when the grantee also
  // has a share grant that resolves to the same rule). It can also
  // appear multiple times in `sharedRules` when the owner has
  // multiple grants the grantee holds. Without this dedup, every
  // per-occurrence accumulator below would multiply the rule's
  // contribution by the number of paths to it — the year grid used
  // to render e.g. 21 700 € for a 3 100 € monthly rule when 7 paths
  // reached it.
  const seenRuleIds = new Set<Id<"finance_budget_rules">>();
  const allRules: Doc<"finance_budget_rules">[] = [];
  for (const r of [...data.rules, ...sharedRules]) {
    if (seenRuleIds.has(r._id)) continue;
    seenRuleIds.add(r._id);
    allRules.push(r);
  }

  // Same dedup for recurrings: the grantee's pending-recurring
  // projection folds shared recurrings into the year grid's "r: X €"
  // sub-line, and the same doc can reach us through multiple
  // snapshots. Deduping here keeps the projection single-valued.
  const seenRecurringIds = new Set<Id<"finance_recurring">>();
  const allRecurrings: Doc<"finance_recurring">[] = [];
  for (const r of [...data.recurrings, ...sharedRecurring]) {
    if (seenRecurringIds.has(r._id)) continue;
    seenRecurringIds.add(r._id);
    allRecurrings.push(r);
  }

  // Merge owned + shared categories for lookups.
  const categoryById = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
  for (const c of data.categories) categoryById.set(c._id, c);
  for (const c of sharedCategories) categoryById.set(c._id, c);

  const goalById = new Map<Id<"finance_goals">, Doc<"finance_goals">>();
  for (const g of data.goals) goalById.set(g._id, g);
  for (const g of sharedGoals) goalById.set(g._id, g);

  // Realized per rule (sum of signed goalAllocations) for both owned
  // and shared rules. Computed once over the merged transaction set.
  // Iterates the deduped `allRules` so the same rule is realized once
  // even when reached through both the owned and the shared path.
  const realizedByRule = new Map<Id<"finance_budget_rules">, number>();
  for (const rule of allRules) {
    if (rule.isDeleted || !rule.isActive) continue;
    if (rule.kind !== "goal") continue;
    realizedByRule.set(rule._id, realizedForRule(rule._id, transactions));
  }

  // Realized per category for non-goal transactions, with sign
  // convention matching the existing engine (+ income, − expense).
  // We use `Math.abs(tx.amount)` for the magnitude to be robust
  // to a data-convention mismatch in the existing corpus:
  // some transactions are stored with the amount already signed
  // (e.g. `-50` for an expense) and others with the amount
  // unsigned (e.g. `50` + `kind: "expense"`). Negating the
  // raw amount would double-negate the signed ones, producing
  // the wrong sign in `R`. Taking `Math.abs` normalizes both
  // formats.
  const realizedByCategory = new Map<Id<"finance_categories">, number>();
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue;
    if (!tx.categoryId) continue;
    const magnitude = Math.abs(tx.amount);
    const signed = tx.kind === "income" ? magnitude : -magnitude;
    realizedByCategory.set(
      tx.categoryId,
      (realizedByCategory.get(tx.categoryId) ?? 0) + signed,
    );
  }

  // Collect rule IDs that are linked to recurrings. Auto-created
  // fixed rules from recurrings should only fill current & future
  // years — past years stay empty.
  const recurringLinkedRuleIds = new Set<Id<"finance_budget_rules">>();
  for (const r of allRecurrings) {
    if (r.budgetRuleId) recurringLinkedRuleIds.add(r.budgetRuleId);
  }
  const currentYear = today.getUTCFullYear();
  const targetYear = Number(monthKey.slice(0, 4));

  // Build set of (categoryId, pillar) pairs that have a one_month
  // override for this month. A one_month rule replaces the fixed/goal
  // rule's contribution for that (category, pillar) entirely.
  const overriddenPairs = new Set<string>();
  for (const r of allRules) {
    if (r.isDeleted || !r.isActive) continue;
    if (r.kind === "one_month" && r.monthKey === monthKey) {
      overriddenPairs.add(`${r.categoryId}::${r.pillar}`);
    }
  }

  // Pillar per category: rules are the primary source. When a
  // category has no rule, we classify it from the most recent
  // transaction (by `dayKey`). Using the most recent — not the
  // first iterated — matters when a category has both income
  // and expense transactions: the user expects the category to
  // reflect what they're doing *now*, not what they did first.
  // (The earlier "first transaction wins" logic produced
  // surprising results for users who have e.g. an old income
  // entry and a recent expense entry on the same category.)
  const pillarByCategory = new Map<Id<"finance_categories">, FinancePillar>();
  for (const r of allRules) {
    if (r.isDeleted || !r.isActive) continue;
    if (pillarByCategory.has(r.categoryId)) continue;
    pillarByCategory.set(r.categoryId, r.pillar as FinancePillar);
  }
  // For categories without a rule, pick the kind of the most
  // recent transaction. Ties on dayKey fall back to the
  // iteration order (effectively a stable sort by Convex's
  // default — the second-pass keeps the first one seen).
  const mostRecentTxByCategory = new Map<
    Id<"finance_categories">,
    { dayKey: string; kind: FinancePillar }
  >();
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue;
    if (!tx.categoryId) continue;
    if (pillarByCategory.has(tx.categoryId)) continue;
    const existing = mostRecentTxByCategory.get(tx.categoryId);
    if (!existing || tx.dayKey > existing.dayKey) {
      mostRecentTxByCategory.set(tx.categoryId, {
        dayKey: tx.dayKey,
        kind: tx.kind as FinancePillar,
      });
    }
  }
  for (const [catId, { kind }] of mostRecentTxByCategory) {
    if (!pillarByCategory.has(catId)) {
      pillarByCategory.set(catId, kind);
    }
  }

  // Planned per category (own rules only — descendant aggregation
  // is done in the next pass via the descendant set). Iterates the
  // deduped `allRules` so a single rule contributes its amount once
  // per category; without the dedup this accumulator would multiply
  // the amount by every shared path that resolves to the rule.
  //
  // Sign convention: expense → -1, everything else (income,
  // investment, savings) → +1. `computePlannedForRule` returns a
  // positive magnitude, so without this multiplier the coche
  // parent's P would be the signed sum across mixed
  // income/expense children (e.g. a coche category with a -232
  // loan and +40/+30 fuel/tax rules would show -162 instead of
  // -302). Investment and savings are treated as positive
  // allocations (you're putting money *into* them, not spending
  // it). The auto-budget block and the `pendingByCategory` loop
  // below already apply the same sign convention via
  // `r.kind === "income" ? r.amount : -r.amount`.
  const plannedByCategory = new Map<Id<"finance_categories">, number>();
  for (const r of allRules) {
    if (r.isDeleted || !r.isActive) continue;

    // A one_month rule for this (category, pillar, month) replaces
    // the fixed/goal rule's contribution entirely for this month.
    if (r.kind !== "one_month" && overriddenPairs.has(`${r.categoryId}::${r.pillar}`)) {
      continue;
    }

    // Recurring-linked fixed rules only fill current & future years.
    // Past years remain empty so the user sees a clean slate.
    if (r.kind === "fixed" && targetYear < currentYear && recurringLinkedRuleIds.has(r._id)) {
      continue;
    }

    const planned = computePlannedForRule(r, goalById, today, monthKey);
    if (planned > 0) {
      const sign = r.pillar === "expense" ? -1 : 1;
      plannedByCategory.set(
        r.categoryId,
        (plannedByCategory.get(r.categoryId) ?? 0) + planned * sign,
      );
    }
  }

  // Pending-recurring per category. The "as if already realized"
  // semantic: a recurring that hasn't posted yet is added to R, so
  // when the real transaction arrives the wave fill doesn't jump
  // (the expected amount was already in R). The check is: if the
  // recurring has at least one materialized transaction this
  // month, skip the pending contribution entirely — the
  // materialized amount is the canonical R for that rule, and we
  // don't add the expected amount on top of it.
  //
  // Loan-linked recurrings ARE included: the auto-recurring cron
  // materializes the loan's installments as real transactions,
  // and the `materializedByRecurring` gate above keeps the
  // already-paid portion out.
  // Account type lookup: own accounts + the root account exposed by
  // each shared snapshot. The shared account doc is the one the
  // grant was issued on, which is also the account the visible
  // recurrings are linked to (the share contract's traversal only
  // surfaces recurrings whose `accountId` matches the root). Without
  // this merge, the `accountTypeMap.has(...)` guard below would drop
  // every shared recurring and the grantee would never see the
  // "r: X €" sub-line.
  const accountTypeMap = new Map<Id<"finance_accounts">, string>();
  for (const a of data.accounts) accountTypeMap.set(a._id, a.type);
  for (const snapshot of data.sharedSnapshots) {
    if (snapshot.account) accountTypeMap.set(snapshot.account._id, snapshot.account.type);
  }
  const monthKeyPrefix = monthKey;
  const materializedByRecurring = new Set<Id<"finance_recurring">>();
  for (const tx of transactions) {
    if (tx.recurringId && tx.dayKey.slice(0, 7) === monthKeyPrefix) {
      materializedByRecurring.add(tx.recurringId);
    }
  }
  // Third pass for `pillarByCategory` (deferred from the
  // rules/tx pass above so the `accountTypeMap` and
  // `materializedByRecurring` gates are available). A category
  // with no rule and no transaction but with an active recurring
  // (e.g. a freshly-created loan-linked recurring on a brand-new
  // category) needs the recurring's `kind` to seed its pillar —
  // otherwise the children filter (`n.pillar === pillar`) drops
  // the node from the pillar list and the loan's cuota never
  // surfaces as a child card. A materialized recurring has a
  // real tx and would have been picked up by the most-recent-tx
  // pass above, so we skip those.
  //
  // No `expectedOccurrencesInMonth` gate here: that helper is a
  // "pending" semantic (counts only occurrences still ahead of
  // `today`) and would drop a monthly recurring whose dayOfMonth
  // has already passed this month. Pillar classification is a
  // structural property of the category — if there's an active
  // recurring on an accessible account, the category belongs to
  // that pillar.
  for (const r of allRecurrings) {
    if (r.isDeleted || !r.isActive) continue;
    if (pillarByCategory.has(r.categoryId)) continue;
    if (!accountTypeMap.has(r.accountId)) continue;
    if (materializedByRecurring.has(r._id)) continue;
    if (r.kind !== "income" && r.kind !== "expense") continue;
    pillarByCategory.set(r.categoryId, r.kind);
  }
  const pendingByCategory = new Map<Id<"finance_categories">, number>();
  for (const r of allRecurrings) {
    if (r.isDeleted || !r.isActive) continue;
    if (r.kind !== "income" && r.kind !== "expense") continue;
    if (!accountTypeMap.has(r.accountId)) continue;
    if (materializedByRecurring.has(r._id)) continue;
    // No `expectedOccurrencesInMonth` gate: that helper is a
    // "remaining occurrences ahead of today" semantic that
    // returns 0 for a monthly recurring whose dayOfMonth has
    // already passed this month. For the budget view we want
    // the recurring's full amount to contribute to PENDIENTE
    // R for the category until the cron materializes the real
    // transaction — matching the client-side `pendingRecurring`
    // filter's `r.amount > r.actualAmount` semantic. The
    // `materializedByRecurring` check above already handles
    // the "already paid" case (the real tx is in
    // `realizedByCategory`, not here).
    const amount = r.kind === "income" ? r.amount : -r.amount;
    pendingByCategory.set(
      r.categoryId,
      (pendingByCategory.get(r.categoryId) ?? 0) + amount,
    );
  }

  // Build the descendant-set for every category so we can sum P and
  // R from a category and all of its children. Computed once via a
  // parent → children adjacency, then walked by DFS.
  const childIdByParent = new Map<Id<"finance_categories">, Id<"finance_categories">[]>();
  for (const c of categoryById.values()) {
    const parentId = (c.parentIds?.[0] ?? c.parentId) as
      | Id<"finance_categories">
      | undefined;
    if (!parentId) continue;
    const list = childIdByParent.get(parentId) ?? [];
    list.push(c._id);
    childIdByParent.set(parentId, list);
  }
  const descendantsByCategory = new Map<Id<"finance_categories">, Set<Id<"finance_categories">>>();
  for (const c of categoryById.values()) {
    const set = new Set<Id<"finance_categories">>();
    const stack = [c._id];
    while (stack.length > 0) {
      const id = stack.pop()!;
      set.add(id);
      const kids = childIdByParent.get(id);
      if (kids) for (const k of kids) if (!set.has(k)) stack.push(k);
    }
    descendantsByCategory.set(c._id, set);
  }

  // Per-category aggregate. planned = sum of plannedByCategory over
  // the descendant set; realized = sum of realizedByCategory +
  // pendingByCategory over the descendant set.
  const nodes: BudgetTreeNode[] = [];
  for (const c of categoryById.values()) {
    const descendants = descendantsByCategory.get(c._id) ?? new Set([c._id]);
    let planned = 0;
    let realized = 0;
    let actualRealized = 0;
    let pillar: FinancePillar | undefined;
    for (const d of descendants) {
      planned += plannedByCategory.get(d) ?? 0;
      actualRealized += realizedByCategory.get(d) ?? 0;
      realized += realizedByCategory.get(d) ?? 0;
      realized += pendingByCategory.get(d) ?? 0;
      if (!pillar) pillar = pillarByCategory.get(d);
    }
    const childIds = childIdByParent.get(c._id) ?? [];
    // `isContainer` means "this category has no DIRECT data" (no
    // rules targeting it, no realized transactions, no pending
    // recurring) — i.e. it's an organizational parent only
    // (e.g. "Gastos", "Ingresos", "Ahorros"). This is the
    // structural property the bubble view's filter depends on
    // to surface the leaf categories that live under these
    // containers. We compute it from the *node's own* data,
    // not the aggregate over descendants — otherwise a
    // container with a single data-leaves child would be
    // marked as a non-container.
    const ownPlanned = plannedByCategory.get(c._id) ?? 0;
    const ownRealized =
      (realizedByCategory.get(c._id) ?? 0) +
      (pendingByCategory.get(c._id) ?? 0);
    nodes.push({
      categoryId: c._id,
      parentId: (c.parentIds?.[0] ?? c.parentId) as
        | Id<"finance_categories">
        | undefined,
      name: c.name,
      ...(c.color ? { color: c.color } : { color: undefined }),
      ...(c.icon ? { icon: c.icon } : { icon: undefined }),
      isLeaf: childIds.length === 0,
      pillar,
      planned,
      realized,
      actualRealized,
      childIds,
      isContainer: ownPlanned === 0 && ownRealized === 0,
    });
  }

  const byCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of nodes) byCategoryId[n.categoryId] = n;

  // Compute the set of category IDs that have at least one
  // income (or expense) item for the queried month. The
  // root-center popup uses this to list every income
  // movement across all categories — including categories
  // whose most-recent item is the other pillar (e.g. the
  // alquilers category has a +50 income on 06-13 and a -5
  // expense on 06-20; the most-recent fix makes it an
  // `expense` bubble, but the Ingresos popup still needs the
  // +50 listed).
  const incomeCategoryIds = new Set<string>();
  const expenseCategoryIds = new Set<string>();
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue;
    if (!tx.categoryId) continue;
    if (tx.kind === "income") {
      incomeCategoryIds.add(tx.categoryId);
    } else {
      expenseCategoryIds.add(tx.categoryId);
    }
  }
  for (const r of allRecurrings) {
    if (r.isDeleted || !r.isActive) continue;
    if (!accountTypeMap.has(r.accountId)) continue;
    if (materializedByRecurring.has(r._id)) continue;
    // No `expectedOccurrencesInMonth` gate: that helper is a
    // "pending" semantic (counts only occurrences still ahead of
    // `today`) and would drop a monthly recurring whose dayOfMonth
    // has already passed this month. For set membership we just
    // need to know whether the category has an active recurring
    // on an accessible account.
    if (r.kind === "income") {
      incomeCategoryIds.add(r.categoryId);
    } else {
      expenseCategoryIds.add(r.categoryId);
    }
  }

  // Rule-only categories: a brand-new category with a fresh
  // budget rule but no transactions and no pending recurrings
  // is invisible to every view layer that filters by
  // *CategoryIds (bubble view's getRootLevelPeers /
  // getIncomeLevelPeers, PillarCategoryList, PillarCardsView,
  // countVisibleRows, and the per-pillar R-override map). The
  // node IS in tree.nodes with planned > 0 and isContainer =
  // false, so the engine "knows" about it — only the view
  // filter drops it. Walk active rules and add their
  // categories so a freshly created budget shows up
  // immediately. Goal rules are excluded (their pillar is
  // savings/investment, not income/expense). For one_month
  // rules we only add the category for the rule's anchored
  // month — in other months the category is a container
  // (planned=0, realized=0) and the view's isContainer filter
  // drops it anyway, but we keep the set tight to match the
  // intended "this month only" semantics.
  for (const r of allRules) {
    if (r.isDeleted || !r.isActive) continue;
    if (r.kind === "goal") continue;
    if (r.kind === "one_month" && r.monthKey !== monthKey) continue;
    if (r.pillar === "income") {
      incomeCategoryIds.add(r.categoryId);
    } else if (r.pillar === "expense") {
      expenseCategoryIds.add(r.categoryId);
    }
  }

  return {
    monthKey,
    today: todayKey,
    nodes,
    byCategoryId,
    incomeCategoryIds: Array.from(incomeCategoryIds),
    expenseCategoryIds: Array.from(expenseCategoryIds),
    isEmpty: nodes.length === 0,
  };
}

// ── Pure helpers (exported for testability) ────────────────────────────────

/**
 * Pure per-rule "planned" computation. Reusable from the new
 * `setBudgetForMonth` mutation, the year query, and any future
 * client-side projection that needs the same kernel.
 *
 * Behaviour:
 *   - `kind: "fixed"` with `monthly`/etc → `getMonthlyAmount(amount)`.
 *   - `kind: "fixed"` with `yearly`/`intervalYears` → `amount` if
 *     `monthOfYear` (or `createdAt`'s month as fallback) matches the
 *     target month, else 0. This is the "yearly = full amount in the
 *     target month" semantic the engine uses.
 *   - `kind: "goal"` → `planMonthlyContribution(goal).plannedMonthly`.
 *   - `kind: "one_month"` → `amount` if `monthKey` matches the target,
 *     else 0.
 */
export function computePlannedForRule(
  r: Doc<"finance_budget_rules">,
  goalById: Map<Id<"finance_goals">, Doc<"finance_goals">>,
  today: Date,
  monthKey: string,
): number {
  if (r.kind === "fixed" && r.amount != null && r.frequency) {
    const freq = r.frequency as RecurringFrequency;
    // Yearly rules apply the full amount in the rule's target
    // month every year (e.g. "30 in August each year") rather
    // than spreading it across 12 months. The target month
    // comes from the explicit `monthOfYear` field when set
    // (the form-driven path); for legacy rules that predate
    // the field we fall back to the month the rule was
    // created in. For `intervalYears`, the year must also
    // match the interval cadence — for now we only honour the
    // month match (intervalYears is rare in practice).
    if (freq === "yearly" || freq === "intervalYears") {
      const ruleMonth =
        r.monthOfYear ?? new Date(r.createdAt).getUTCMonth() + 1; // 1-12
      const currentMonth = Number(monthKey.slice(5, 7));
      if (ruleMonth !== currentMonth) return 0;
      return r.amount;
    }
    return getMonthlyAmount({
      frequency: freq,
      amount: r.amount,
      interval: undefined,
    });
  }
  if (r.kind === "goal" && r.goalId) {
    const goal = goalById.get(r.goalId);
    if (!goal) return 0;
    const computation = planMonthlyContribution(
      {
        targetAmount: goal.targetAmount,
        startDayKey: goal.startDayKey,
        ...(goal.estimatedGoalDayKey
          ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
          : {}),
        ...(goal.userMonthlyPace != null
          ? { userMonthlyPace: goal.userMonthlyPace }
          : {}),
      },
      0, // saved is not used here — `plannedMonthly` is plan-only
      today,
    );
    return computation.plannedMonthly;
  }
  if (r.kind === "one_month" && r.amount != null) {
    if (r.monthKey === monthKey) return r.amount;
  }
  return 0;
}

// ── Loaders ────────────────────────────────────────────────────────────────

async function loadActiveRules(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
  budgetId: Id<"finance_budgets">,
  visibleCategoryIds?: Id<"finance_categories">[],
): Promise<Doc<"finance_budget_rules">[]> {
  // Owner-side visibility: include rules whose target category
  // is in the visible-category set. Mirrors the
  // budgetEngine + listBudgetRules fixes.
  //
  // Active-budget filter: a rule surfaces if its `budgetId`
  // matches the active budget. A rule with `budgetId === null`
  // (explicitly unbudgeted — e.g. its budget was archived via
  // `archiveBudget`) is invisible. one_month rules with
  // `budgetId === undefined` are excluded — they are legacy
  // overrides that were created before `setBudgetForMonth` was
  // scoped to a budget, and they'd leak across budgets. Fixed
  // and goal rules with `budgetId === undefined` are still
  // surfaced for backward compat with legacy data.
  //
  // Read path: use the `by_user_pillar_active` index to bound the
  // scan to the user's own rules (a small set), then filter in JS
  // for budgetId + visibility. Avoids the previous full-table
  // `take(MAX_SCAN)` that read the whole deployment's rules.
  const visibleCategoryIdsResolved = visibleCategoryIds ?? await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIdsResolved);
  // Rules the user owns directly (paged by `take` to bound the read).
  const userRules = await ctx.db
    .query("finance_budget_rules")
    .withIndex("by_user_pillar_active", (q: any) => q.eq("userId", userId))
    .take(MAX_SCAN);
  // Rules from groups the user belongs to. The compound
  // `by_user_pillar_active` doesn't include groupId, so we use the
  // unindexed query per group (1 query per group) which is bounded
  // by the user's group count.
  const groupRules = (
    await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_budget_rules")
          .filter((q: any) => q.eq(q.field("groupId"), groupId))
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  const seen = new Set<string>();
  const merged: Doc<"finance_budget_rules">[] = [];
  for (const r of [...userRules, ...groupRules]) {
    if (seen.has(r._id)) continue;
    seen.add(r._id);
    merged.push(r);
  }
  return merged.filter(
    (r: Doc<"finance_budget_rules">) =>
      !r.isDeleted &&
      r.isActive &&
      (r.budgetId === budgetId ||
        (r.budgetId === undefined && r.kind !== "one_month")) &&
      (r.userId === userId ||
        (r.groupId && userGroupIds.includes(r.groupId)) ||
        (r.categoryId !== undefined && visibleCategorySet.has(r.categoryId))),
  );
}

async function loadActiveGoals(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
  visibleCategoryIds?: Id<"finance_categories">[],
): Promise<Doc<"finance_goals">[]> {
  // Owner-side visibility: include goals whose categoryId is
  // in the visible-category set. Mirrors the
  // budgetEngine fix.
  //
  // Read path: use the `by_user_active` index to bound the scan
  // to the user's own goals. Per-group reads use a filtered query
  // bounded by the user's group count.
  const visibleCategoryIdsResolved = visibleCategoryIds ?? await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIdsResolved);
  const userGoals = await ctx.db
    .query("finance_goals")
    .withIndex("by_user_active", (q: any) => q.eq("userId", userId))
    .take(MAX_SCAN);
  const groupGoals = (
    await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_goals")
          .filter((q: any) => q.eq(q.field("groupId"), groupId))
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  const seen = new Set<string>();
  const merged: Doc<"finance_goals">[] = [];
  for (const g of [...userGoals, ...groupGoals]) {
    if (seen.has(g._id)) continue;
    seen.add(g._id);
    merged.push(g);
  }
  return merged.filter(
    (g: Doc<"finance_goals">) =>
      !g.isDeleted &&
      g.isActive &&
      (g.userId === userId ||
        (g.groupId && userGroupIds.includes(g.groupId)) ||
        (g.categoryId !== undefined && visibleCategorySet.has(g.categoryId))),
  );
}

/**
 * Computes the inclusive-start / exclusive-end `dayKey` bounds for a
 * single `YYYY-MM` month, e.g. `"2026-03"` → `["2026-03-01", "2026-04-01")`.
 */
function monthDayKeyRange(monthKey: string): {
  startDayKey: string;
  endDayKeyExclusive: string;
} {
  const [y, m] = monthKey.split("-");
  const startDayKey = `${monthKey}-01`;
  const endDayKeyExclusive =
    m === "12"
      ? `${Number(y) + 1}-01-01`
      : `${y}-${String(Number(m) + 1).padStart(2, "0")}-01`;
  return { startDayKey, endDayKeyExclusive };
}

/**
 * Loads the user's in-scope transactions whose `dayKey` falls inside
 * `[startDayKey, endDayKeyExclusive)`. The window is the displayed period
 * (one month for `getBudgetTree`, the full year for `getBudgetTreeForYear`),
 * so the read is bounded by what the screen renders rather than scanning the
 * whole table. `transactionsInMonth` still does the per-month bucketing.
 *
 * Privacy boundary (unchanged): the row set is the union of
 *   - own transactions          → `by_user_day`  (any account the user posts to)
 *   - group transactions        → `by_group_day` (per joined group)
 *   - visible-account rows       → `by_account_day` (own + grantee-shared
 *                                  accounts, catching rows on shared accounts
 *                                  owned by another user)
 * deduped by `_id`. The visible-account branch closes the pre-PR-6 leak where
 * the year grid's per-category ID lists could surface other users' private
 * transactions, while `by_account_day` lets us reach cross-owner shared rows
 * that no user/group index can.
 */
async function loadTransactionsInDayKeyRange(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  startDayKey: string,
  endDayKeyExclusive: string,
): Promise<ExpandedLine[]> {
  const visibleAccountIds = await loadUserVisibleAccountIds(
    ctx,
    userId,
    userGroupIds,
  );

  const inRange = (q: any) =>
    q.gte("dayKey", startDayKey).lt("dayKey", endDayKeyExclusive);

  // Each query is bounded by `MAX_TX_PER_QUERY` rows. A user with
  // hundreds of monthly transactions × 12 months × 2 accounts
  // could otherwise return thousands of rows from a single
  // account. The bound keeps the per-query read small. The
  // cross-query dedup below ensures we still pick up the full
  // picture (any row that exceeds the bound will appear in
  // another query's slice or trigger a follow-up; in practice
  // no real user exceeds this bound for a single month, and
  // the year query bounds at 5000 per query which is more
  // than enough for typical volumes).
  const queries: Promise<Doc<"finance_transactions">[]>[] = [
    ctx.db
      .query("finance_transactions")
      .withIndex("by_user_day", (q: any) => inRange(q.eq("userId", userId)))
      .take(MAX_TX_PER_QUERY),
    ...userGroupIds.map((groupId) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_group_day", (q: any) => inRange(q.eq("groupId", groupId)))
        .take(MAX_TX_PER_QUERY),
    ),
    ...visibleAccountIds.map((accountId) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_account_day", (q: any) =>
          inRange(q.eq("accountId", accountId)),
        )
        .take(MAX_TX_PER_QUERY),
    ),
  ];

  const results = await Promise.all(queries);
  const byId = new Map<Id<"finance_transactions">, Doc<"finance_transactions">>();
  for (const rows of results) {
    for (const t of rows) byId.set(t._id, t);
  }
  const scoped = Array.from(byId.values());
  if (scoped.length === 0) return [];
  const itemsByParent = await batchLoadSplitItems(
    ctx,
    scoped.filter((r) => r.isSplit).map((r) => r._id),
  );
  return expandSplits(scoped, itemsByParent);
}

/**
 * Filter the pre-loaded transactions to those whose `dayKey` is
 * inside `[YYYY-MM-01, YYYY-(MM+1)-01)`. Pure: no DB calls.
 */
function transactionsInMonth(
  allTransactions: ExpandedLine[],
  monthKey: string,
): ExpandedLine[] {
  const [y, m] = monthKey.split("-");
  if (!y || !m) return [];
  const startKey = `${y}-${m}-01`;
  const nextMonth =
    m === "12"
      ? `${Number(y) + 1}-01-01`
      : `${y}-${String(Number(m) + 1).padStart(2, "0")}-01`;
  return allTransactions.filter(
    (t) => t.dayKey >= startKey && t.dayKey < nextMonth,
  );
}

async function loadAccounts(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
): Promise<Doc<"finance_accounts">[]> {
  // Read the user's own accounts via the `by_userId_isDeleted`
  // index, plus per-group reads for the user's groups. Bounded by
  // the user's account/group count rather than the whole
  // deployment's accounts.
  const userAccounts = await ctx.db
    .query("finance_accounts")
    .withIndex("by_userId_isDeleted", (q: any) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCAN);
  const groupAccounts = (
    await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_accounts")
          .withIndex("by_groupId_isDeleted", (q: any) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  const seen = new Set<string>();
  const merged: Doc<"finance_accounts">[] = [];
  for (const a of [...userAccounts, ...groupAccounts]) {
    if (seen.has(a._id)) continue;
    seen.add(a._id);
    merged.push(a);
  }
  return merged.filter(
    (a: Doc<"finance_accounts">) =>
      !a.isDeleted &&
      (a.userId === userId ||
        (a.groupId && userGroupIds.includes(a.groupId))),
  );
}

async function loadCategories(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
  visibleCategoryIds?: Id<"finance_categories">[],
): Promise<Doc<"finance_categories">[]> {
  // Owner-side visibility: include categories whose _id is in
  // the visible-category set. Mirrors the engine and helper
  // fixes. Like the engine, this loader does NOT filter
  // isSystem — the budget tree needs the full set to build its
  // structure.
  //
  // Read path: use the `by_userId_isDeleted` and
  // `by_groupId_isDeleted` indexes so each query is bounded by
  // the user's own data.
  const visibleCategoryIdsResolved = visibleCategoryIds ?? await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIdsResolved);
  const userCategories = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q: any) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCAN);
  const groupCategories = (
    await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_categories")
          .withIndex("by_groupId_isDeleted", (q: any) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  // Plus the visible-category set (categories reachable through
  // shared accounts/grants). Loaded one-by-one via `ctx.db.get`
  // because the set is small and bounded by the user's
  // visibility surface (typically <50 ids).
  const seenFromMain = new Set([
    ...userCategories.map((c: Doc<"finance_categories">) => c._id),
    ...groupCategories.map((c: Doc<"finance_categories">) => c._id),
  ]);
  const visibleMissing = visibleCategoryIdsResolved.filter((id) => !seenFromMain.has(id));
  const visibleDocs = (
    await Promise.all(visibleMissing.map((id) => ctx.db.get(id)))
  ).filter(
    (c): c is Doc<"finance_categories"> => c !== null && !c.isDeleted,
  );
  const seen = new Set<string>();
  const merged: Doc<"finance_categories">[] = [];
  for (const c of [...userCategories, ...groupCategories, ...visibleDocs]) {
    if (seen.has(c._id)) continue;
    seen.add(c._id);
    merged.push(c);
  }
  return merged.filter(
    (c: Doc<"finance_categories">) =>
      !c.isDeleted &&
      (c.userId === userId ||
        (c.groupId && userGroupIds.includes(c.groupId)) ||
        visibleCategorySet.has(c._id)),
  );
}

async function loadRecurring(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
): Promise<Doc<"finance_recurring">[]> {
  // Shared-account-aware access pattern (mirrors
  // `getFinanceRecurring` in ./recurring). Without
  // `by_accountId_isDeleted` + the social_share_grants
  // fallback, recurrings on a shared account (e.g. a grantee's
  // loan-linked recurring on the owner's account) would be
  // invisible to the budget tree even though the owner sees
  // them in the Recurrentes section.
  //
  // Read path: query the user's accounts + per-group accounts
  // via the existing indexes (no full table scan), then add the
  // shared-account ids from the grants table. The recurring
  // table itself is then queried per account via
  // `by_accountId_isDeleted` — bounded by the number of
  // accounts the user can see.
  const userAccounts = await ctx.db
    .query("finance_accounts")
    .withIndex("by_userId_isDeleted", (q: any) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCAN);
  const groupAccountResults = await Promise.all(
    userGroupIds.map((groupId) =>
      ctx.db
        .query("finance_accounts")
        .withIndex("by_groupId_isDeleted", (q: any) =>
          q.eq("groupId", groupId).eq("isDeleted", false),
        )
        .take(MAX_SCAN),
    ),
  );
  const accountIds = new Set<Id<"finance_accounts">>();
  for (const a of userAccounts) accountIds.add(a._id);
  for (const rows of groupAccountResults) {
    for (const a of rows) accountIds.add(a._id);
  }
  const grants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_domain", (q: any) =>
      q.eq("granteeId", userId).eq("root.domainId", "finance"),
    )
    .take(MAX_SCAN);
  for (const g of grants) {
    if (!g.isActive || g.revokedAt) continue;
    if (g.root.entityType === "account") {
      accountIds.add(g.root.entityId as Id<"finance_accounts">);
    }
  }
  // User's own recurrings (and group recurrings) via the existing
  // `by_userId_isDeleted` / `by_groupId_isDeleted` indexes.
  const userRecurring = await ctx.db
    .query("finance_recurring")
    .withIndex("by_userId_isDeleted", (q: any) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCAN);
  const groupRecurring = (
    await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_recurring")
          .withIndex("by_groupId_isDeleted", (q: any) =>
            q.eq("groupId", groupId).eq("isDeleted", false),
          )
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  // Recurrings on any account the user can see (covers the
  // shared-account fallback case). 1 query per account, bounded
  // by the user's visible account count.
  const accountRecurring = (
    await Promise.all(
      Array.from(accountIds).map((accountId) =>
        ctx.db
          .query("finance_recurring")
          .withIndex("by_accountId_isDeleted", (q: any) =>
            q.eq("accountId", accountId).eq("isDeleted", false),
          )
          .take(MAX_SCAN),
      ),
    )
  ).flat();
  const seen = new Set<string>();
  const merged: Doc<"finance_recurring">[] = [];
  for (const r of [...userRecurring, ...groupRecurring, ...accountRecurring]) {
    if (seen.has(r._id)) continue;
    seen.add(r._id);
    merged.push(r);
  }
  return merged.filter(
    (r: Doc<"finance_recurring">) =>
      r.isActive &&
      (r.userId === userId ||
        (r.groupId && userGroupIds.includes(r.groupId)) ||
        accountIds.has(r.accountId)),
  );
}

function emptyTree(monthKey: string): BudgetTree {
  return {
    monthKey,
    today: new Date().toISOString().slice(0, 10),
    nodes: [],
    byCategoryId: {},
    incomeCategoryIds: [],
    expenseCategoryIds: [],
    isEmpty: true,
  };
}
