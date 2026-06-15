import { useCallback, useState } from "react";

import { useConvexMutation } from "@/lib/convex/mutations";
import { api, type Id } from "@/lib/convex/queries";
import type { RecurringFrequency } from "./useRecurringForm";

export type FinancePillar = "income" | "expense" | "savings" | "investment";

export type BudgetRuleFormKind = "fixed" | "one_month";

export type UseBudgetRuleFormReturn = {
  pillar: FinancePillar;
  categoryId: Id<"finance_categories"> | undefined;
  setCategoryId: (id: Id<"finance_categories"> | undefined) => void;
  amount: string;
  setAmount: (value: string) => void;
  kind: BudgetRuleFormKind;
  setKind: (kind: BudgetRuleFormKind) => void;
  frequency: RecurringFrequency;
  setFrequency: (value: RecurringFrequency) => void;
  error: string | null;
  isSubmitting: boolean;
  handleSubmit: () => Promise<boolean>;
  resetForm: () => void;
};

const INITIAL_STATE = {
  categoryId: undefined as Id<"finance_categories"> | undefined,
  amount: "",
  kind: "fixed" as BudgetRuleFormKind,
  frequency: "monthly" as RecurringFrequency,
};

export function useBudgetRuleForm(
  pillar: FinancePillar,
  preselectedCategoryId?: Id<"finance_categories">,
): UseBudgetRuleFormReturn {
  const createRule = useConvexMutation(api["finance/budgetRules"].createBudgetRule);

  const [categoryId, setCategoryId] = useState<
    Id<"finance_categories"> | undefined
  >(preselectedCategoryId ?? INITIAL_STATE.categoryId);
  const [amount, setAmount] = useState(INITIAL_STATE.amount);
  const [kind, setKind] = useState<BudgetRuleFormKind>(INITIAL_STATE.kind);
  const [frequency, setFrequency] = useState<RecurringFrequency>(
    INITIAL_STATE.frequency,
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setCategoryId(preselectedCategoryId ?? INITIAL_STATE.categoryId);
    setAmount(INITIAL_STATE.amount);
    setKind(INITIAL_STATE.kind);
    setFrequency(INITIAL_STATE.frequency);
    setError(null);
  }, [preselectedCategoryId]);

  const handleSubmit = useCallback(async () => {
    const parsed = Number.parseFloat(amount.replace(",", "."));
    if (!categoryId) {
      setError("Selecciona una categoría");
      return false;
    }
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Importe inválido");
      return false;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      if (kind === "one_month") {
        await createRule({
          categoryId,
          pillar,
          kind: "one_month",
          amount: parsed,
        });
      } else {
        await createRule({
          categoryId,
          pillar,
          kind: "fixed",
          amount: parsed,
          frequency,
        });
      }
      resetForm();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "No se pudo guardar";
      setError(message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [amount, categoryId, createRule, frequency, kind, pillar, resetForm]);

  return {
    pillar,
    categoryId,
    setCategoryId,
    amount,
    setAmount,
    kind,
    setKind,
    frequency,
    setFrequency,
    error,
    isSubmitting,
    handleSubmit,
    resetForm,
  };
}
