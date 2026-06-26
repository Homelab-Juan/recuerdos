import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useEffect, useState } from "react";

import { useConvexMutation } from "@/lib/convex/mutations";
import { useCachedQuery } from "@/shared/hooks/useCachedQuery";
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
  monthOfYear: number | undefined;
  isActive: boolean;
  createdAt: number;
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
  /**
   * The dayKey (e.g. "2026-08-15") of the picked date for a
   * yearly rule. Initial value comes from `rule.monthOfYear`
   * (with the current year and day=15 as placeholders) or
   * from `rule.createdAt` for legacy rules that predate the
   * field. The user can change it; on submit we send
   * `monthOfYear` to `updateBudgetRule` only when the picked
   * month actually differs from the rule's current
   * `monthOfYear`, so an unrelated edit (e.g. amount only)
   * never wipes the field.
   */
  monthOfYearDayKey: string | undefined;
  setMonthOfYearDayKey: (value: string | undefined) => void;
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Builds a dayKey ("YYYY-MM-DD") for a given year, month
 * (1-12) and day. Used to pre-fill the datepicker for an
 * existing yearly rule whose target month is stored in
 * `monthOfYear` (or derived from `createdAt` for legacy
 * rules). Day 15 is the placeholder — the day is
 * irrelevant for the engine, but a real date gives the
 * datepicker a valid starting point.
 */
function buildDayKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Extracts the month number (1-12) from a dayKey
 * ("YYYY-MM-DD"). Returns undefined if the input is not a
 * valid dayKey.
 */
function dayKeyToMonth(dayKey: string | undefined): number | undefined {
  if (!dayKey) return undefined;
  const month = Number(dayKey.slice(5, 7));
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined;
  return month;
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
  const [monthOfYearDayKey, setMonthOfYearDayKey] = useState<
    string | undefined
  >(undefined);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!rule) return;
    setCategoryId(rule.categoryId);
    setAmount(rule.amount !== undefined ? String(rule.amount) : "");
    setKind(rule.kind === "one_month" ? "one_month" : "fixed");
    setFrequency(frequencyOrDefault(rule.frequency));
    setError(null);
    // For yearly rules, pre-fill the datepicker with a real
    // dayKey so the picker opens on the right month. Prefer
    // the explicit `monthOfYear`; fall back to `createdAt`
    // for legacy rules that predate the field.
    if (rule.frequency === "yearly") {
      const month =
        rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1;
      const date = new Date(rule.createdAt);
      const year = date.getUTCFullYear();
      setMonthOfYearDayKey(buildDayKey(year, month, 15));
    } else {
      setMonthOfYearDayKey(undefined);
    }
  }, [rule]);

  const resetForm = useCallback(() => {
    if (!rule) return;
    setCategoryId(rule.categoryId);
    setAmount(rule.amount !== undefined ? String(rule.amount) : "");
    setKind(rule.kind === "one_month" ? "one_month" : "fixed");
    setFrequency(frequencyOrDefault(rule.frequency));
    setError(null);
    if (rule.frequency === "yearly") {
      const month =
        rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1;
      const date = new Date(rule.createdAt);
      const year = date.getUTCFullYear();
      setMonthOfYearDayKey(buildDayKey(year, month, 15));
    } else {
      setMonthOfYearDayKey(undefined);
    }
  }, [rule]);

  const handleSubmit = useCallback(async () => {
    if (!rule) return false;
    const parsed = Number.parseFloat(amount.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Importe inválido");
      return false;
    }
    if (kind === "fixed" && frequency === "yearly") {
      const month = dayKeyToMonth(monthOfYearDayKey);
      if (month === undefined) {
        setError("Selecciona el mes del año");
        return false;
      }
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
        // Only send monthOfYear when the picked month
        // actually differs from the rule's current value, so
        // an edit of an unrelated field doesn't wipe the
        // stored month.
        const pickedMonth = dayKeyToMonth(monthOfYearDayKey);
        const monthChanged =
          frequency === "yearly" && pickedMonth !== rule.monthOfYear;
        await updateRule({
          ruleId: rule.ruleId,
          amount: parsed,
          frequency,
          ...(monthChanged && pickedMonth !== undefined
            ? { monthOfYear: pickedMonth }
            : {}),
        });
      }
      return true;
    } catch (e) {
      const message = resolveErrorMessage(e);
      setError(message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [amount, frequency, kind, monthOfYearDayKey, rule, updateRule]);

  const handleArchive = useCallback(async () => {
    if (!rule) return false;
    setIsSubmitting(true);
    setError(null);
    try {
      await archiveRule({ ruleId: rule.ruleId });
      return true;
    } catch (e) {
      const message = resolveErrorMessage(e);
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
    monthOfYearDayKey,
    setMonthOfYearDayKey,
    handleSubmit,
    handleArchive,
    resetForm,
  };
}
