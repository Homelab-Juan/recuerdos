// ── Pillar bubble engine ─────────────────────────────────────────────────────
//
// Public read surface for the goal-oriented budget engine. Combines
// `finance_budget_rules`, `finance_goals`, and `finance_transactions`
// into a unified `PillarRow[]` for a month, segmented by the four
// pillars (income, expense, savings, investment).
//
// Computation per row:
//   planned    = Σ (fixed-rule amount × monthlyFactor)        for fixed rules
//               + Σ (planMonthlyContribution(goal).plannedMonthly) for goal rules
//   realized   = Σ (signed goalAllocations.amount)             for goal rules
//               + Σ (income/expense transactions matching category/account)
//   pending    = Σ (future-dated real transactions in this month)
//               + Σ (future-dated scheduled recurrings for fixed rules)
//
// The engine is read-only and self-contained. It does not write to any
// table; callers (UI hooks) subscribe via useQuery.

import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, type ScopeArgs } from "./scope";
import {
  type FinancePillar,
  financePillarValidator,
} from "./validators";
import {
  planMonthlyContribution,
  realizedForRule,
  type GoalAllocation,
} from "./goalMath";
import { getMonthlyAmount, type RecurringFrequency } from "./recurring";
import { batchLoadSplitItems, expandSplits, type ExpandedLine } from "./splitExpansion";
import {
  collectSharedDocs,
  loadSharedFinanceSnapshots,
} from "./sharedVisibility";
import { isBudgetedTransaction } from "./transactionHelpers";
import {
  loadUserVisibleAccountIds,
  loadUserVisibleCategoryIds,
} from "./visibilityLoader";
import type { Doc, Id } from "../_generated/dataModel";

// ── Public types ───────────────────────────────────────────────────────────

export type PillarRow = {
  id: string;
  name: string;
  pillar: FinancePillar;
  color?: string;
  categoryId?: Id<"finance_categories">;
  goalId?: Id<"finance_goals">;
  ruleId?: Id<"finance_budget_rules">;
  planned: number;
  realized: number;
  pending: number;
  monthsUntilTarget?: number;
  goalStatus?: "on_track" | "behind" | "ahead";
  isContainer?: boolean;
  ruleKind?: "fixed" | "goal" | "one_month";
  isShared?: boolean;
  ownerId?: Id<"users">;
};

export type PillarBubbleView = {
  monthKey: string;
  today: string;
  rows: PillarRow[];
  totalsByPillar: Record<FinancePillar, { planned: number; realized: number; pending: number }>;
  /**
   * True when the engine produced no rows. Two reasons: (a) the
   * user has no active budget, in which case the UI shows the
   * "no active budget" empty state; (b) the user has an active
   * budget but it has no rules for this month, in which case the
   * UI shows the "no rules" empty state. The UI checks
   * `getActiveBudget` separately to distinguish the two.
   */
  isEmpty: boolean;
};

const MAX_SCAN = 500;

// ── Public queries ─────────────────────────────────────────────────────────

export const getPillarBubbleView = query({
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
     * the engine reads `users.activeBudgetId`. When null, the
     * engine returns an empty view + `isEmpty: true`.
     */
    budgetId: v.optional(v.id("finance_budgets")),
  },
  handler: async (ctx, args): Promise<PillarBubbleView> => {
    const userId = await requireAuth(ctx);
    if (!userId) return emptyView(args.monthKey);

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scope: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);

    const budgetId =
      args.budgetId ?? (await getActiveBudgetIdInternal(ctx, userId));
    if (!budgetId) return emptyView(args.monthKey);

    const [rules, goals, transactions, accounts, categories, recurrings, sharedSnapshots] =
      await Promise.all([
        loadActiveRules(ctx, userId, userGroupIds, scope, budgetId),
        loadActiveGoals(ctx, userId, userGroupIds, scope),
        loadMonthTransactions(ctx, userId, userGroupIds, scope, args.monthKey),
        loadAccounts(ctx, userId, userGroupIds, scope),
        loadCategories(ctx, userId, userGroupIds, scope),
        loadRecurring(ctx, userId, userGroupIds, scope),
        loadSharedFinanceSnapshots(ctx, userId, scope),
      ]);

    const sharedRules = collectSharedDocs(sharedSnapshots, (s) => s.budgetRules);
    const sharedGoals = collectSharedDocs(sharedSnapshots, (s) => s.goals);
    const sharedCategories = collectSharedDocs(sharedSnapshots, (s) => s.categories);
    const sharedTransactions = collectSharedDocs(sharedSnapshots, (s) => s.transactions);

    // A rule can be reachable through both `rules` (when the grantee
    // shares a group with the owner, so `loadActiveRules` includes
    // the rule via group membership) and `sharedRules` (when the
    // grantee also has a share grant on the rule). It can also
    // appear multiple times in `sharedRules` if the owner has
    // multiple grants the grantee holds. Pre-compute the deduped
    // "share-only" set here so the row-builder loop below doesn't
    // emit duplicate rows or multiply `t.planned` / `t.realized` /
    // `t.pending` per occurrence.
    const ownRuleIds = new Set<Id<"finance_budget_rules">>();
    for (const rule of rules) ownRuleIds.add(rule._id);
    const seenSharedRuleIds = new Set<Id<"finance_budget_rules">>();
    const sharedRulesToRender: typeof sharedRules = [];
    for (const rule of sharedRules) {
      if (ownRuleIds.has(rule._id)) continue;
      if (seenSharedRuleIds.has(rule._id)) continue;
      seenSharedRuleIds.add(rule._id);
      sharedRulesToRender.push(rule);
    }

    // No rules + no goals = empty budget. Skip building the tree
    // entirely — the UI shows the "no rules" empty state.
    if (
      rules.length === 0 &&
      goals.length === 0 &&
      sharedRulesToRender.length === 0 &&
      sharedGoals.length === 0
    ) {
      return emptyView(args.monthKey);
    }

    // Merge owned + shared categories/goals/rules for lookups.
    const categoryById = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
    for (const c of categories) categoryById.set(c._id, c);
    for (const c of sharedCategories) categoryById.set(c._id, c);

    const goalById = new Map<Id<"finance_goals">, Doc<"finance_goals">>();
    for (const g of goals) goalById.set(g._id, g);
    for (const g of sharedGoals) goalById.set(g._id, g);

    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const a of accounts) accountTypeMap.set(a._id, a.type);

    // Filter shared transactions to this month. `loadMonthTransactions`
    // already filters the owned side, so the merged set is a union of
    // the (already-expanded) owned lines and the (raw) shared docs
    // within the month. Shared docs are still raw because the
    // visibility layer does not run `expandSplits`; the engine
    // iterates them with a deletedAt guard and treats the
    // `goalAllocations` field, which is set on the parent doc, as the
    // canonical allocation. A split parent's children ride along via
    // the `expandSplits` pass inside `loadMonthTransactions`; if the
    // shared snapshot happens to contain a split parent, we exclude
    // the parent and let the owned-side expansion produce its lines.
    const sharedMonthTxs = sharedTransactions.filter(
      (t) => t.dayKey.slice(0, 7) === args.monthKey && !t.deletedAt && t.isSplit !== true,
    );

    const monthTxs: ExpandedLine[] = [
      ...transactions,
      ...sharedMonthTxs.map((doc) => ({
        id: doc._id,
        parentId: doc._id,
        isSplitChild: false,
        amount: doc.amount,
        accountId: doc.accountId,
        ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
        kind: doc.kind as ExpandedLine["kind"],
        dayKey: doc.dayKey,
        occurredAt: doc.occurredAt,
        ...(doc.categoryId ? { categoryId: doc.categoryId } : {}),
        ...(doc.savingId ? { savingId: doc.savingId as unknown as Id<"finance_goals"> } : {}),
        ...(doc.pillar ? { pillar: doc.pillar as ExpandedLine["pillar"] } : {}),
        ...(doc.goalAllocations && doc.goalAllocations.length > 0
          ? { goalAllocations: doc.goalAllocations }
          : {}),
        ...(doc.loanId ? { loanId: doc.loanId } : {}),
        ...(doc.recurringId ? { recurringId: doc.recurringId } : {}),
        ...(doc.storeId ? { storeId: doc.storeId } : {}),
        ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
      })),
    ];

    // Realized per rule (sum of signed goalAllocations), including
    // both owned and shared rules against the merged transaction set.
    // The shared side iterates the deduped `sharedRulesToRender` so
    // a single rule's allocation isn't summed once per grant path.
    const realizedByRule = new Map<Id<"finance_budget_rules">, number>();
    for (const rule of rules) {
      if (rule.kind !== "goal") continue;
      realizedByRule.set(rule._id, realizedForRule(rule._id, monthTxs));
    }
    for (const rule of sharedRulesToRender) {
      if (rule.isDeleted || !rule.isActive) continue;
      if (rule.kind !== "goal") continue;
      realizedByRule.set(rule._id, realizedForRule(rule._id, monthTxs));
    }

    // Realized per category for non-goal transactions
    const realizedByCategory = new Map<string, number>();
    for (const tx of monthTxs) {
      if (!isBudgetedTransaction(tx)) continue;
      if (!tx.categoryId) continue;
      const signed = tx.kind === "income" ? tx.amount : -tx.amount;
      const key = `${tx.pillar ?? "expense"}::${tx.categoryId}`;
      realizedByCategory.set(key, (realizedByCategory.get(key) ?? 0) + signed);
    }

    // Pending: future-dated real transactions in the month
    const pendingByCategory = new Map<string, number>();
    for (const tx of monthTxs) {
      if (tx.dayKey <= todayKey) continue;
      if (!isBudgetedTransaction(tx)) continue;
      if (!tx.categoryId) continue;
      const signed = tx.kind === "income" ? tx.amount : -tx.amount;
      const key = `${tx.pillar ?? "expense"}::${tx.categoryId}`;
      pendingByCategory.set(key, (pendingByCategory.get(key) ?? 0) + signed);
    }

    // Pending: future-dated recurring occurrences this month
    const pendingByRecurringKey = new Map<string, number>();
    for (const r of recurrings) {
      if (r.isDeleted || !r.isActive) continue;
      if (r.loanId) continue;
      if (!accountTypeMap.has(r.accountId)) continue;
      const monthExpected = expectedOccurrencesInMonth(r, args.monthKey, today);
      if (monthExpected === 0) continue;
      // We only count "future" pending - if the occurrence day is in
      // the past, the engine has already counted it via realized
      // (because the auto-recurring cron materializes it).
      if (r.kind === "income") {
        pendingByRecurringKey.set(`income::${r.categoryId}`, r.amount * monthExpected);
      } else {
        pendingByRecurringKey.set(`expense::${r.categoryId}`, -r.amount * monthExpected);
      }
    }

    // Build rows: one per active rule
    const rows: PillarRow[] = [];
    const totals: Record<FinancePillar, { planned: number; realized: number; pending: number }> = {
      income: { planned: 0, realized: 0, pending: 0 },
      expense: { planned: 0, realized: 0, pending: 0 },
      savings: { planned: 0, realized: 0, pending: 0 },
      investment: { planned: 0, realized: 0, pending: 0 },
    };

    for (const rule of rules) {
      const category = categoryById.get(rule.categoryId);
      const catName = category?.name ?? "Sin categoría";

      let planned = 0;
      let realized = 0;
      let pending = 0;
      let monthsUntilTarget: number | undefined;
      let goalStatus: "on_track" | "behind" | "ahead" | undefined;

      if (rule.kind === "fixed" && rule.amount != null && rule.frequency) {
        const freq = rule.frequency as RecurringFrequency;
        if (freq === "yearly" || freq === "intervalYears") {
          const ruleMonth = rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1;
          const currentMonth = Number(args.monthKey.slice(5, 7));
          planned = ruleMonth === currentMonth ? rule.amount : 0;
        } else {
          const monthly = getMonthlyAmount({
            frequency: freq,
            amount: rule.amount,
            interval: undefined,
          });
          planned = monthly;
        }
        realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
        pending =
          (pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0) +
          (pendingByRecurringKey.get(`${rule.pillar}::${rule.categoryId}`) ?? 0);
      } else if (rule.kind === "goal" && rule.goalId) {
        const goal = goalById.get(rule.goalId);
        if (!goal) continue;
        const saved = realizedByRule.get(rule._id) ?? 0;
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
          saved,
          today,
        );
        planned = computation.plannedMonthly;
        realized = saved;
        monthsUntilTarget = computation.monthsLeft;
        goalStatus = computation.status;
        pending = 0; // pending for goals is shown as the planned - realized diff
      } else if (rule.kind === "one_month" && rule.amount != null) {
        // A one_month rule only contributes in the month it is anchored
        // to. For any other month the row is suppressed by the
        // (planned == 0) check below.
        if (rule.monthKey === args.monthKey) {
          planned = rule.amount;
          realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
          pending = pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
        }
      }

      // Suppress rows with no activity (planned=0 AND realized=0 AND pending=0)
      if (planned === 0 && realized === 0 && pending === 0) continue;

      rows.push({
        id: rule._id,
        name: catName,
        pillar: rule.pillar as FinancePillar,
        ...(category?.color ? { color: category.color } : {}),
        categoryId: rule.categoryId,
        ruleId: rule._id,
        ...(rule.kind === "goal" && rule.goalId ? { goalId: rule.goalId } : {}),
        planned,
        realized,
        pending,
        ...(monthsUntilTarget !== undefined ? { monthsUntilTarget } : {}),
        ...(goalStatus ? { goalStatus } : {}),
        ruleKind: rule.kind,
        ...(rule.frequency ? { frequency: rule.frequency } : {}),
        ...(rule.monthKey ? { monthKey: rule.monthKey } : {}),
      });

      const t = totals[rule.pillar as FinancePillar];
      t.planned += planned;
      t.realized += realized;
      t.pending += pending;
    }

    // Synthetic parent rows: for every parent of a child category
    // that has a rule, emit a single aggregate row. The aggregate
    // sums planned/realized/pending of its children. The parent
    // row is not editable (no ruleId) and acts as a drill-down
    // entry: tapping it opens the category list scoped to the
    // parent's children.
    const childToParent = new Map<
      Id<"finance_categories">,
      { parentId: Id<"finance_categories">; pillar: FinancePillar }
    >();
    for (const rule of rules) {
      if (rule.isDeleted || !rule.isActive) continue;
      const childCategory = categoryById.get(rule.categoryId);
      if (!childCategory) continue;
      const parentIds = childCategory.parentIds ?? [];
      // Use the first parent (categories typically have a single
      // primary parent; multi-parent is rare).
      const parentId = parentIds[0];
      if (!parentId) continue;
      childToParent.set(rule.categoryId, {
        parentId,
        pillar: rule.pillar as FinancePillar,
      });
    }

    const childKeysByParent = new Map<
      Id<"finance_categories">,
      Array<{ categoryId: Id<"finance_categories">; pillar: FinancePillar }>
    >();
    for (const rule of rules) {
      if (rule.isDeleted || !rule.isActive) continue;
      const parentInfo = childToParent.get(rule.categoryId);
      if (!parentInfo) continue;
      const list = childKeysByParent.get(parentInfo.parentId) ?? [];
      // Dedupe by categoryId+pillar.
      if (
        !list.some(
          (c) =>
            c.categoryId === rule.categoryId && c.pillar === parentInfo.pillar,
        )
      ) {
        list.push({ categoryId: rule.categoryId, pillar: parentInfo.pillar });
      }
      childKeysByParent.set(parentInfo.parentId, list);
    }

    for (const [parentId, childKeys] of childKeysByParent) {
      const parentCategory = categoryById.get(parentId);
      if (!parentCategory) continue;
      // Group children by pillar.
      const byPillar = new Map<FinancePillar, Id<"finance_categories">[]>();
      for (const ck of childKeys) {
        const arr = byPillar.get(ck.pillar) ?? [];
        arr.push(ck.categoryId);
        byPillar.set(ck.pillar, arr);
      }
      for (const [pillar, childCategoryIds] of byPillar) {
        let planned = 0;
        let realized = 0;
        let pending = 0;
        for (const cid of childCategoryIds) {
          const key = `${pillar}::${cid}`;
          realized += realizedByCategory.get(key) ?? 0;
          pending += pendingByCategory.get(key) ?? 0;
        }
        // Planned for parent = sum of child rules' planned values.
        for (const rule of rules) {
          if (rule.isDeleted || !rule.isActive) continue;
          if (rule.pillar !== pillar) continue;
          if (!childCategoryIds.includes(rule.categoryId)) continue;
          if (rule.kind === "fixed" && rule.amount != null && rule.frequency) {
            const freq = rule.frequency as RecurringFrequency;
            if (freq === "yearly" || freq === "intervalYears") {
              const ruleMonth = rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1;
              const currentMonth = Number(args.monthKey.slice(5, 7));
              if (ruleMonth === currentMonth) {
                planned += rule.amount;
              }
            } else {
              const monthly = getMonthlyAmount({
                frequency: freq,
                amount: rule.amount,
                interval: undefined,
              });
              planned += monthly;
            }
          } else if (rule.kind === "goal") {
            // Goal rules carry their own logic; skip in aggregate.
            continue;
          } else if (rule.kind === "one_month" && rule.amount != null) {
            if (rule.monthKey === args.monthKey) {
              planned += rule.amount;
            }
          }
        }
        if (planned === 0 && realized === 0 && pending === 0) continue;
        rows.push({
          id: `__parent__::${parentId}::${pillar}`,
          name: parentCategory.name,
          pillar,
          categoryId: parentId,
          planned,
          realized,
          pending,
          isContainer: true,
        });
      }
    }

    // Shared rules: render even if no activity so the grantee can see
    // the owner's plan for the month. Iterates `sharedRulesToRender`
    // (deduped against `rules` and by `_id`) so a single rule produces
    // one row and contributes its planned/realized/pending once to the
    // pillar totals — without this, multiple grants reaching the same
    // rule would push N rows and multiply the totals.
    for (const rule of sharedRulesToRender) {
      if (rule.isDeleted || !rule.isActive) continue;
      const category = categoryById.get(rule.categoryId);
      const catName = category?.name ?? "Sin categoría";

      let planned = 0;
      let realized = 0;
      let pending = 0;
      let monthsUntilTarget: number | undefined;
      let goalStatus: "on_track" | "behind" | "ahead" | undefined;

      if (rule.kind === "fixed" && rule.amount != null && rule.frequency) {
        const freq = rule.frequency as RecurringFrequency;
        if (freq === "yearly" || freq === "intervalYears") {
          const ruleMonth = rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1;
          const currentMonth = Number(args.monthKey.slice(5, 7));
          planned = ruleMonth === currentMonth ? rule.amount : 0;
        } else {
          const monthly = getMonthlyAmount({
            frequency: freq,
            amount: rule.amount,
            interval: undefined,
          });
          planned = monthly;
        }
        realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
        pending = pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
      } else if (rule.kind === "goal" && rule.goalId) {
        const goal = goalById.get(rule.goalId);
        if (!goal) continue;
        const saved = realizedByRule.get(rule._id) ?? 0;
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
          saved,
          today,
        );
        planned = computation.plannedMonthly;
        realized = saved;
        monthsUntilTarget = computation.monthsLeft;
        goalStatus = computation.status;
        pending = 0;
      } else if (rule.kind === "one_month" && rule.amount != null) {
        if (rule.monthKey === args.monthKey) {
          planned = rule.amount;
          realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
          pending = pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0;
        }
      }

      rows.push({
        id: rule._id,
        name: catName,
        pillar: rule.pillar as FinancePillar,
        categoryId: rule.categoryId,
        ruleId: rule._id,
        ...(rule.kind === "goal" && rule.goalId ? { goalId: rule.goalId } : {}),
        planned,
        realized,
        pending,
        ...(monthsUntilTarget !== undefined ? { monthsUntilTarget } : {}),
        ...(goalStatus ? { goalStatus } : {}),
        ruleKind: rule.kind,
        ...(rule.frequency ? { frequency: rule.frequency } : {}),
        ...(rule.monthKey ? { monthKey: rule.monthKey } : {}),
        isShared: true,
        ownerId: rule.userId,
      });

      const t = totals[rule.pillar as FinancePillar];
      t.planned += planned;
      t.realized += realized;
      t.pending += pending;
    }

    // Synthetic parent rows for shared rules.
    const sharedChildToParent = new Map<
      Id<"finance_categories">,
      { parentId: Id<"finance_categories">; pillar: FinancePillar }
    >();
    for (const rule of sharedRulesToRender) {
      if (rule.isDeleted || !rule.isActive) continue;
      const childCategory = categoryById.get(rule.categoryId);
      if (!childCategory) continue;
      const parentIds = childCategory.parentIds ?? [];
      const parentId = parentIds[0];
      if (!parentId) continue;
      sharedChildToParent.set(rule.categoryId, {
        parentId,
        pillar: rule.pillar as FinancePillar,
      });
    }
    const sharedChildKeysByParent = new Map<
      Id<"finance_categories">,
      Array<{ categoryId: Id<"finance_categories">; pillar: FinancePillar }>
    >();
    for (const rule of sharedRulesToRender) {
      if (rule.isDeleted || !rule.isActive) continue;
      const info = sharedChildToParent.get(rule.categoryId);
      if (!info) continue;
      const list = sharedChildKeysByParent.get(info.parentId) ?? [];
      if (
        !list.some(
          (c) =>
            c.categoryId === rule.categoryId && c.pillar === info.pillar,
        )
      ) {
        list.push({ categoryId: rule.categoryId, pillar: info.pillar });
      }
      sharedChildKeysByParent.set(info.parentId, list);
    }
    for (const [parentId, childKeys] of sharedChildKeysByParent) {
      const parentCategory = categoryById.get(parentId);
      if (!parentCategory) continue;
      const byPillar = new Map<FinancePillar, Id<"finance_categories">[]>();
      for (const ck of childKeys) {
        const arr = byPillar.get(ck.pillar) ?? [];
        arr.push(ck.categoryId);
        byPillar.set(ck.pillar, arr);
      }
      for (const [pillar, childCategoryIds] of byPillar) {
        let planned = 0;
        let realized = 0;
        let pending = 0;
        for (const cid of childCategoryIds) {
          const key = `${pillar}::${cid}`;
          realized += realizedByCategory.get(key) ?? 0;
          pending += pendingByCategory.get(key) ?? 0;
        }
        rows.push({
          id: `__shared_parent__::${parentId}::${pillar}`,
          name: parentCategory.name,
          pillar,
          categoryId: parentId,
          planned,
          realized,
          pending,
          isContainer: true,
          isShared: true,
        });
      }
    }

    // Add container rows for savings and investment (only if at least one
    // child rule exists for the pillar)
    for (const pillar of ["savings", "investment"] as const) {
      const hasChildren = rows.some((r) => r.pillar === pillar);
      if (!hasChildren) continue;
      const t = totals[pillar];
      rows.unshift({
        id: `__container__::${pillar}`,
        name: `pillar.${pillar}`,
        pillar,
        planned: t.planned,
        realized: t.realized,
        pending: t.pending,
        isContainer: true,
      });
    }

    return {
      monthKey: args.monthKey,
      today: todayKey,
      rows,
      totalsByPillar: totals,
      isEmpty: rows.length === 0,
    };
  },
});

// ── Loaders ────────────────────────────────────────────────────────────────

async function loadActiveRules(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
  budgetId: Id<"finance_budgets">,
): Promise<Doc<"finance_budget_rules">[]> {
  // Owner-side visibility for rules: a rule whose target category
  // is in the visible-category set should surface even when its
  // userId is someone else's. Mirrors the categories/stores fix.
  //
  // Active-budget filter: a rule surfaces if its `budgetId`
  // matches the active budget, or if the field is `undefined`
  // (legacy data, pre-feature). `null` is the strict
  // "unbudgeted" sentinel set by `archiveBudget` — those rows
  // are invisible. See `getBudgetTree.loadActiveRules` for the
  // canonical comment.
  const visibleCategoryIds = await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIds);
  const q = ctx.db.query("finance_budget_rules");
  const all = await q.take(MAX_SCAN);
  return all.filter(
    (r: Doc<"finance_budget_rules">) =>
      !r.isDeleted &&
      r.isActive &&
      (r.budgetId === undefined || r.budgetId === budgetId) &&
      (r.userId === userId ||
        (r.groupId && userGroupIds.includes(r.groupId)) ||
        (r.categoryId !== undefined && visibleCategorySet.has(r.categoryId))),
  );
}

async function getActiveBudgetIdInternal(
  ctx: any,
  userId: Id<"users">,
): Promise<Id<"finance_budgets"> | null> {
  const user = await ctx.db.get(userId);
  if (!user || !user.activeBudgetId) return null;
  const budget = await ctx.db.get(user.activeBudgetId);
  if (!budget || budget.isDeleted) return null;
  if (budget.userId !== userId) return null;
  return budget._id;
}

async function loadActiveGoals(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
): Promise<Doc<"finance_goals">[]> {
  // Owner-side visibility for goals: a goal whose categoryId is
  // in the visible-category set should surface even when its
  // userId is someone else's. Mirrors the rules fix.
  const visibleCategoryIds = await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIds);
  const all = await ctx.db.query("finance_goals").take(MAX_SCAN);
  return all.filter(
    (g: Doc<"finance_goals">) =>
      !g.isDeleted &&
      g.isActive &&
      (g.userId === userId ||
        (g.groupId && userGroupIds.includes(g.groupId)) ||
        (g.categoryId !== undefined && visibleCategorySet.has(g.categoryId))),
  );
}

async function loadMonthTransactions(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  _scope: ScopeArgs,
  monthKey: string,
): Promise<ExpandedLine[]> {
  const [y, m] = monthKey.split("-");
  if (!y || !m) return [];
  const startKey = `${y}-${m}-01`;
  const nextMonth =
    m === "12" ? `${Number(y) + 1}-01-01` : `${y}-${String(Number(m) + 1).padStart(2, "0")}-01`;

  // Privacy: same scoping rule as `budgetTree.loadAllTransactions`
  // (PR 6). The previous implementation took the full table and
  // only filtered by dayKey, leaking other users' category IDs
  // into the engine's per-category aggregate. Scoped to own +
  // group + transactions on visible accounts.
  const visibleAccountIds = await loadUserVisibleAccountIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleAccountSet = new Set(visibleAccountIds);
  const all = await ctx.db.query("finance_transactions").take(MAX_SCAN);
  const parents = all.filter(
    (t: Doc<"finance_transactions">) =>
      t.dayKey >= startKey &&
      t.dayKey < nextMonth &&
      (t.userId === userId ||
        (t.groupId !== undefined && userGroupIds.includes(t.groupId)) ||
        visibleAccountSet.has(t.accountId)),
  );
  if (parents.length === 0) return [];
  const itemsByParent = await batchLoadSplitItems(
    ctx,
    parents.map((r: Doc<"finance_transactions">) => r._id),
  );
  return expandSplits(parents, itemsByParent);
}

async function loadAccounts(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scope: ScopeArgs,
): Promise<Doc<"finance_accounts">[]> {
  const all = await ctx.db.query("finance_accounts").take(MAX_SCAN);
  return all.filter(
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
): Promise<Doc<"finance_categories">[]> {
  // Owner-side visibility for categories: a category whose id is
  // in the visible-category set should surface even when its
  // userId is someone else's. Mirrors the categories fix at the
  // public helper. Note: this loader does NOT filter isSystem —
  // unlike getFinanceCategories, the engine needs the full set to
  // build its tree structure.
  const visibleCategoryIds = await loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleCategorySet = new Set(visibleCategoryIds);
  const all = await ctx.db.query("finance_categories").take(MAX_SCAN);
  return all.filter(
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
  // Owner-side visibility for recurrings: a recurring whose
  // accountId is in the user's visible-account set should
  // surface even when its userId is someone else's. Mirrors
  // the pattern in budgetTree.loadRecurring.
  const visibleAccountIds = await loadUserVisibleAccountIds(
    ctx,
    userId,
    userGroupIds,
  );
  const visibleAccountSet = new Set(visibleAccountIds);
  const all = await ctx.db.query("finance_recurring").take(MAX_SCAN);
  return all.filter(
    (r: Doc<"finance_recurring">) =>
      !r.isDeleted &&
      r.isActive &&
      (r.userId === userId ||
        (r.groupId && userGroupIds.includes(r.groupId)) ||
        visibleAccountSet.has(r.accountId)),
  );
}

// ── Pending projection ─────────────────────────────────────────────────────

// Returns the number of times a recurring rule is expected to fire in
// the given month from today onwards. Today is the cutoff: occurrences
// already in the past are assumed to have been materialized by the
// autoRecurring cron and are counted in "realized".
//
// Exported for reuse by `convex/finance/budgetTree.ts`, which applies
// the same projection but folds the result into `R` (the "as if
// already realized" semantic per the bubble redesign spec) rather
// than into a separate `pending` field.
export function expectedOccurrencesInMonth(
  r: Doc<"finance_recurring">,
  monthKey: string,
  today: Date,
): number {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 0;

  const todayKey = today.toISOString().slice(0, 10);
  const monthStart = new Date(Date.UTC(y, m - 1, 1));
  const monthEnd = new Date(Date.UTC(y, m, 1));

  // For frequencies that fire once per relevant period within the
  // month, we project forward from today. We return 1 for "this
  // frequency is expected to fire before month-end" and 0 otherwise.
  // A more precise computation (counting N occurrences for daily/weekly)
  // can be added in a follow-up; for now this matches what the user
  // sees in the existing dashboard.
  switch (r.frequency as RecurringFrequency) {
    case "daily": {
      const todayMonth = today.getUTCMonth() + 1;
      const todayYear = today.getUTCFullYear();
      if (todayYear !== y || todayMonth !== m) return 0;
      const daysLeft = Math.max(0, Math.floor((monthEnd.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)));
      return daysLeft;
    }
    case "weekly": {
      const todayMonth = today.getUTCMonth() + 1;
      const todayYear = today.getUTCFullYear();
      if (todayYear !== y || todayMonth !== m) return 0;
      if (r.dayOfWeek === undefined) return 0;
      // 4 weeks of remaining weeks from today to month-end is enough
      // granularity for a "pending" number.
      return Math.min(4, Math.max(0, Math.floor((monthEnd.getTime() - today.getTime()) / (7 * 24 * 60 * 60 * 1000))));
    }
    case "monthly":
    case "intervalMonths": {
      // The autoRecurring cron materializes the row on the day; once
      // done, the row is "realized" not "pending". So pending for
      // monthly rules is: 1 if today's day < the rule's dayOfMonth
      // and the rule is in this month, else 0.
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case "yearly":
    case "intervalYears": {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case "semiMonthly": {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      if (!r.daysOfMonth) return 0;
      const todayDay = today.getUTCDate();
      return r.daysOfMonth.filter((d) => d > todayDay).length;
    }
  }
  return 0;
}

function emptyView(monthKey: string): PillarBubbleView {
  return {
    monthKey,
    today: new Date().toISOString().slice(0, 10),
    rows: [],
    totalsByPillar: {
      income: { planned: 0, realized: 0, pending: 0 },
      expense: { planned: 0, realized: 0, pending: 0 },
      savings: { planned: 0, realized: 0, pending: 0 },
      investment: { planned: 0, realized: 0, pending: 0 },
    },
    isEmpty: true,
  };
}

void financePillarValidator;
