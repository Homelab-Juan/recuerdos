import { useCallback, useMemo } from "react";

import { useCachedQuery } from "@/hooks/useCachedQuery";
import { api, type Id } from "@/lib/convex/queries";

import { useFinanceScope } from "./useFinanceScope";

export type PlanificacionRuleRow = {
  ruleId: Id<"finance_budget_rules">;
  pillar: "income" | "expense" | "savings" | "investment";
  kind: "fixed" | "goal";
  categoryId: Id<"finance_categories">;
  amount?: number;
  frequency?: string;
  goalId?: Id<"finance_goals">;
  isActive: boolean;
};

export type PlanificacionGoalRow = {
  goalId: Id<"finance_goals">;
  name: string;
  pillar: "savings" | "investment";
  targetAmount: number;
  currentValue: number;
  remainingValue: number;
  percentComplete: number;
  plannedMonthly: number;
  monthsUntilTarget?: number;
  goalStatus?: "on_track" | "behind" | "ahead";
};

export type UsePlanificacionDataResult = {
  isLoading: boolean;
  rules: PlanificacionRuleRow[];
  goals: PlanificacionGoalRow[];
  rulesByPillar: Record<"income" | "expense" | "savings" | "investment", PlanificacionRuleRow[]>;
  goalsByPillar: Record<"savings" | "investment", PlanificacionGoalRow[]>;
};

/**
 * Hook backing the rewritten PlanificacionScreen. Reads from the
 * new budget-rules and finance_goals tables. Existing loans and
 * recurring state are not part of this hook; the screen reads them
 * via separate hooks.
 */
export function usePlanificacionData(): UsePlanificacionDataResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const rulesRaw = useCachedQuery(
    api["finance/budgetRules"].listBudgetRules,
    scopeQueryParams,
  ) as PlanificacionRuleRow[] | undefined;

  const goalsRaw = useCachedQuery(
    api["finance/financeGoals"].listGoalsWithProgress,
    scopeQueryParams,
  ) as PlanificacionGoalRow[] | undefined;

  const rules = useMemo(() => rulesRaw ?? [], [rulesRaw]);
  const goals = useMemo(() => goalsRaw ?? [], [goalsRaw]);

  const rulesByPillar = useMemo(() => {
    const groups: Record<
      "income" | "expense" | "savings" | "investment",
      PlanificacionRuleRow[]
    > = { income: [], expense: [], savings: [], investment: [] };
    for (const r of rules) groups[r.pillar].push(r);
    return groups;
  }, [rules]);

  const goalsByPillar = useMemo(() => {
    const groups: Record<"savings" | "investment", PlanificacionGoalRow[]> = {
      savings: [],
      investment: [],
    };
    for (const g of goals) groups[g.pillar].push(g);
    return groups;
  }, [goals]);

  const isLoading = rulesRaw === undefined || goalsRaw === undefined;

  void useCallback;
  return {
    isLoading,
    rules,
    goals,
    rulesByPillar,
    goalsByPillar,
  };
}
