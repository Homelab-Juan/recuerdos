// ── Budget tree engine helpers ─────────────────────────────────────────────
//
// The `getBudgetTree` / `getBudgetTreeForYear` queries were removed in the
// needs-decision cleanup (doc 22). This file keeps `computePlannedForRule`
// — the pure per-rule "planned" kernel — plus the response type shapes that
// the barrel still re-exports.

import type { Doc, Id } from "../_generated/dataModel";
import { planMonthlyContribution } from "./goalMath";
import { getMonthlyAmount, type RecurringFrequency } from "./budgetMath";
import type { FinancePillar } from "./validators";

// ── Public types ───────────────────────────────────────────────────────────

export type PillarScopedAmounts = {
  planned: number;
  realized: number;
};

export type BudgetTreeNode = {
  categoryId: Id<"finance_categories">;
  parentId: Id<"finance_categories"> | undefined;
  name: string;
  color: string | undefined;
  icon: string | undefined;
  isLeaf: boolean;
  pillar: FinancePillar | undefined;
  planned: number;
  realized: number;
  actualRealized?: number;
  childIds: Id<"finance_categories">[];
  isContainer: boolean;
  byPillar: Record<FinancePillar, PillarScopedAmounts>;
};

export type BudgetTree = {
  monthKey: string;
  today: string;
  nodes: BudgetTreeNode[];
  byCategoryId: Record<string, BudgetTreeNode>;
  incomeCategoryIds: string[];
  expenseCategoryIds: string[];
  isEmpty: boolean;
};

export type BudgetYearGrid = {
  year: number;
  today: string;
  months: string[];
  byMonth: Record<string, BudgetTree>;
};

// ── Pure per-rule "planned" computation ────────────────────────────────────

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
