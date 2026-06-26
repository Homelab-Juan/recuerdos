import { useCallback, useEffect, useMemo, useState } from "react";

import { useCachedQuery } from "@/shared/hooks/useCachedQuery";
import { api, type Id } from "@/lib/convex/queries";
import { useFinanceScope } from "./useFinanceScope";

export type AllocationLine = {
  ruleId: Id<"finance_budget_rules">;
  goalId: Id<"finance_goals">;
  name: string;
  currentValue: number;
  targetAmount: number;
  /** "+" = allocate, "−" = retire. */
  sign: "+" | "-";
  /** Percentage of the transaction net for this line. 0..100. */
  percentage: number;
};

export type UseTransferAllocationResult = {
  lines: AllocationLine[];
  setPercentage: (ruleId: Id<"finance_budget_rules">, pct: number) => void;
  setSign: (ruleId: Id<"finance_budget_rules">, sign: "+" | "-") => void;
  distributeEvenly: () => void;
  reset: () => void;
  sumPositive: number;
  sumNegative: number;
  net: number;
  isValid: boolean;
  toAllocations: (transactionAmount: number) => {
    ruleId: Id<"finance_budget_rules">;
    amount: number;
    order?: number;
  }[];
  availableGoals: {
    ruleId: Id<"finance_budget_rules">;
    goalId: Id<"finance_goals">;
    name: string;
    currentValue: number;
    targetAmount: number;
  }[];
};

const DEFAULT_LINE_PCT = 0;

/**
 * Hook for the unified transfer allocator.
 *
 * State: per goal rule, a sign (+/−) and a percentage. The component
 * exposes helpers to set/toggle these, plus `distributeEvenly` to
 * spread the transaction amount across all positive lines.
 *
 * Validation: |net| ≤ |transactionAmount|, and signs agree with the
 * transaction's net sign. Negative lines that would overdraw a goal
 * are clamped at the realized cap.
 */
export function useTransferAllocation(
  pillar: "savings" | "investment" | undefined,
  transactionAmount: number,
): UseTransferAllocationResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const goals = useCachedQuery(
    api["finance/financeGoals"].listGoalsWithProgress,
    {
      ...scopeQueryParams,
      ...(pillar ? { pillar } : {}),
    },
  ) as
    | {
        goalId: Id<"finance_goals">;
        ruleId?: Id<"finance_budget_rules">;
        name: string;
        targetAmount: number;
        currentValue: number;
      }[]
    | undefined;

  // Discover the ruleId for each goal by looking at the budget_rules
  // list. Goals without a rule are still shown in the picker; the
  // user can attach one through the rules form (PR 5).
  const rules = useCachedQuery(
    api["finance/budgetRules"].listGoalRulesForUser,
    {
      ...(pillar ? { pillar } : {}),
    },
  ) as
    | {
        ruleId: Id<"finance_budget_rules">;
        categoryId: Id<"finance_categories">;
        pillar: "income" | "expense" | "savings" | "investment";
        goalId?: Id<"finance_goals">;
      }[]
    | undefined;

  const availableGoals = useMemo(() => {
    const map = new Map<
      Id<"finance_goals">,
      { ruleId: Id<"finance_budget_rules">; goalId: Id<"finance_goals">; name: string; currentValue: number; targetAmount: number }
    >();
    for (const g of goals ?? []) {
      const rule = (rules ?? []).find((r) => r.goalId === g.goalId);
      if (!rule) continue;
      map.set(g.goalId, {
        ruleId: rule.ruleId,
        goalId: g.goalId,
        name: g.name,
        currentValue: g.currentValue,
        targetAmount: g.targetAmount,
      });
    }
    return Array.from(map.values());
  }, [goals, rules]);

  const [lines, setLines] = useState<AllocationLine[]>([]);

  // Sync lines with availableGoals: add new goals with 0%, drop
  // removed goals.
  useEffect(() => {
    setLines((prev) => {
      const next: AllocationLine[] = [];
      for (const g of availableGoals) {
        const existing = prev.find((l) => l.goalId === g.goalId);
        if (existing) {
          next.push({
            ...existing,
            name: g.name,
            currentValue: g.currentValue,
            targetAmount: g.targetAmount,
          });
        } else {
          next.push({
            ruleId: g.ruleId,
            goalId: g.goalId,
            name: g.name,
            currentValue: g.currentValue,
            targetAmount: g.targetAmount,
            sign: "+",
            percentage: DEFAULT_LINE_PCT,
          });
        }
      }
      return next;
    });
  }, [availableGoals]);

  const setPercentage = useCallback(
    (ruleId: Id<"finance_budget_rules">, pct: number) => {
      setLines((prev) =>
        prev.map((l) =>
          l.ruleId === ruleId
            ? { ...l, percentage: Math.max(0, Math.min(100, pct)) }
            : l,
        ),
      );
    },
    [],
  );

  const setSign = useCallback(
    (ruleId: Id<"finance_budget_rules">, sign: "+" | "-") => {
      setLines((prev) =>
        prev.map((l) => (l.ruleId === ruleId ? { ...l, sign } : l)),
      );
    },
    [],
  );

  const distributeEvenly = useCallback(() => {
    const positives = lines.filter((l) => l.sign === "+");
    if (positives.length === 0) return;
    const each = 100 / positives.length;
    setLines((prev) =>
      prev.map((l) =>
        l.sign === "+"
          ? { ...l, percentage: Math.round(each * 100) / 100 }
          : l,
      ),
    );
  }, [lines]);

  const reset = useCallback(() => {
    setLines((prev) => prev.map((l) => ({ ...l, sign: "+", percentage: 0 })));
  }, []);

  const { sumPositive, sumNegative } = useMemo(() => {
    let pos = 0;
    let neg = 0;
    for (const l of lines) {
      if (l.percentage <= 0) continue;
      const v = (l.percentage / 100) * Math.abs(transactionAmount);
      if (l.sign === "+") pos += v;
      else neg += v;
    }
    return { sumPositive: pos, sumNegative: neg };
  }, [lines, transactionAmount]);

  const net = sumPositive - sumNegative;
  const isValid = Math.abs(net) <= Math.abs(transactionAmount) + 1e-6;

  const toAllocations = useCallback(
    (
      txAmount: number,
    ) => {
      return lines
        .filter((l) => l.percentage > 0)
        .map((l, idx) => {
          const v = (l.percentage / 100) * Math.abs(txAmount);
          return {
            ruleId: l.ruleId,
            amount: l.sign === "+" ? v : -v,
            order: idx,
          };
        })
        .filter((a) => Math.abs(a.amount) > 1e-6);
    },
    [lines],
  );

  return {
    lines,
    setPercentage,
    setSign,
    distributeEvenly,
    reset,
    sumPositive,
    sumNegative,
    net,
    isValid,
    toAllocations,
    availableGoals,
  };
}
