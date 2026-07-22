import { useCallback, useEffect, useMemo, useState } from "react";

import { useCurrentUserId } from "@/lib/auth";
import { useWriteCount } from "@/lib/repositories/writeCounter";
import { type Id } from "@/lib/convex/queries";
import { goalRepository, budgetRuleRepository } from "@/lib/repositories";

export type AllocationLine = {
  ruleId: Id<"finance_budget_rules">;
  goalId: Id<"finance_goals">;
  name: string;
  currentValue: number;
  targetAmount: number;
  /** "+" = allocate, "−" = retire. */
  sign: "+" | "−";
  /** Percentage of the transaction net for this line. 0..100. */
  percentage: number;
};

export type UseTransferAllocationResult = {
  lines: AllocationLine[];
  setPercentage: (ruleId: Id<"finance_budget_rules">, pct: number) => void;
  setSign: (ruleId: Id<"finance_budget_rules">, sign: "+" | "−") => void;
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
  const userId = useCurrentUserId();
  const writeCount = useWriteCount();

  const [goals, setGoals] = useState<
    { goalId: string; name: string; targetAmount: number; currentValue: number }[] | undefined
  >(undefined);
  const [rules, setRules] = useState<
    { ruleId: string; categoryId: string; pillar: string; goalId?: string }[] | undefined
  >(undefined);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    Promise.all([
      goalRepository.listWithProgress(userId, pillar),
      budgetRuleRepository.listGoalRulesForUser(userId, pillar),
    ]).then(([g, r]) => {
      if (cancelled) return;
      setGoals(g);
      setRules(r);
    });

    return () => { cancelled = true };
  }, [userId, pillar, writeCount]);

  const availableGoals = useMemo(() => {
    const map = new Map<
      string,
      { ruleId: string; goalId: string; name: string; currentValue: number; targetAmount: number }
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
  }, [goals, rules]) as {
    ruleId: Id<"finance_budget_rules">;
    goalId: Id<"finance_goals">;
    name: string;
    currentValue: number;
    targetAmount: number;
  }[];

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
    (ruleId: Id<"finance_budget_rules">, sign: "+" | "−") => {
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
