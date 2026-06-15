import { useCallback, useEffect, useState } from "react";

import { useConvexMutation } from "@/lib/convex/mutations";
import { useCachedQuery } from "@/hooks/useCachedQuery";
import { api, type Id } from "@/lib/convex/queries";

import type { BudgetRuleFormKind } from "./useBudgetRuleForm";
import type { RecurringFrequency } from "./useRecurringForm";

export type EditableRule = {
  ruleId: Id<"finance_budget_rules">;
  userId: Id<"users">;
  categoryId: Id<"finance_categories">;
  pillar: "income" | "expense" | "savings" | "investment";
  kind: "fixed" | "goal" | "one_month";
  amount: number | undefined;
  frequency: string | undefined;
  goalId: Id<"finance_goals"> | undefined;
  monthKey: string | undefined;
  isActive: boolean;
};

export type UseEditBudgetRuleFormReturn = {
  isLoading: boolean;
  rule: EditableRule | null;
  error: string | null;
  isSubmitting: boolean;
  categoryId: Id<"finance_categories">;
  amount: string;
  setAmount: (value: string) => void;
  kind: BudgetRuleFormKind;
  setKind: (kind: BudgetRuleFormKind) => void;
  frequency: RecurringFrequency;
  setFrequency: (value: RecurringFrequency) => void;
  handleSubmit: () => Promise<boolean>;
  handleArchive: () => Promise<boolean>;
  resetForm: () => void;
};

const INITIAL_AMOUNT = "";
const INITIAL_FREQUENCY: RecurringFrequency = "monthly";

function frequencyOrDefault(value: string | undefined): RecurringFrequency {
  switch (value) {
    case "daily":
    case "weekly":
    case "semiMonthly":
    case "monthly":
    case "intervalMonths":
    case "yearly":
    case "intervalYears":
      return value;
    default:
      return INITIAL_FREQUENCY;
  }
}

/**
 * Edit-mode form for an existing `finance_budget_rules` row.
 *
 * Loads the rule via `getRuleById`, pre-fills the local state, and
 * routes `handleSubmit` to `updateBudgetRule`. Use the same
 * `BudgetRuleFormModal` component that powers create-mode.
 */
export function useEditBudgetRuleForm(
  ruleId: Id<"finance_budget_rules"> | null,
): UseEditBudgetRuleFormReturn {
  const updateRule = useConvexMutation(api["finance/budgetRules"].updateBudgetRule);
  const archiveRule = useConvexMutation(api["finance/budgetRules"].archiveBudgetRule);

  const rule = useCachedQuery(
    api["finance/budgetRules"].getRuleById,
    ruleId ? { ruleId } : "skip",
  ) as EditableRule | null | undefined;

  const isLoading = ruleId !== null && rule === undefined;

  const [categoryId, setCategoryId] = useState<Id<"finance_categories"> | null>(null);
  const [amount, setAmount] = useState<string>(INITIAL_AMOUNT);
  const [kind, setKind] = useState<BudgetRuleFormKind>("fixed");
  const [frequency, setFrequency] = useState<RecurringFrequency>(INITIAL_FREQUENCY);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!rule) return;
    setCategoryId(rule.categoryId);
    setAmount(rule.amount !== undefined ? String(rule.amount) : "");
    setKind(rule.kind === "one_month" ? "one_month" : "fixed");
    setFrequency(frequencyOrDefault(rule.frequency));
    setError(null);
  }, [rule]);

  const resetForm = useCallback(() => {
    if (!rule) return;
    setCategoryId(rule.categoryId);
    setAmount(rule.amount !== undefined ? String(rule.amount) : "");
    setKind(rule.kind === "one_month" ? "one_month" : "fixed");
    setFrequency(frequencyOrDefault(rule.frequency));
    setError(null);
  }, [rule]);

  const handleSubmit = useCallback(async () => {
    if (!rule) return false;
    const parsed = Number.parseFloat(amount.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Importe inválido");
      return false;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      if (kind === "one_month") {
        await updateRule({
          ruleId: rule.ruleId,
          amount: parsed,
        });
      } else {
        await updateRule({
          ruleId: rule.ruleId,
          amount: parsed,
          frequency,
        });
      }
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "No se pudo guardar";
      setError(message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [amount, frequency, kind, rule, updateRule]);

  const handleArchive = useCallback(async () => {
    if (!rule) return false;
    setIsSubmitting(true);
    setError(null);
    try {
      await archiveRule({ ruleId: rule.ruleId });
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "No se pudo eliminar";
      setError(message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [archiveRule, rule]);

  return {
    isLoading,
    rule: rule ?? null,
    error,
    isSubmitting,
    categoryId: categoryId ?? rule?.categoryId ?? ("" as Id<"finance_categories">),
    amount,
    setAmount,
    kind,
    setKind,
    frequency,
    setFrequency,
    handleSubmit,
    handleArchive,
    resetForm,
  };
}
