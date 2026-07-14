import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useState } from "react"

import { useCurrentUserId } from "@/lib/auth"
import { budgetRuleRepository } from "@/lib/repositories/finance/budgetRuleRepository"
import type { Id } from "@/lib/convex/queries"
import type { RecurringFrequency } from "./useRecurringForm"

export type FinancePillar = "income" | "expense" | "savings" | "investment"

export type BudgetRuleFormKind = "fixed" | "one_month"

export type UseBudgetRuleFormReturn = {
  pillar: FinancePillar
  categoryId: Id<"finance_categories"> | undefined
  setCategoryId: (id: Id<"finance_categories"> | undefined) => void
  amount: string
  setAmount: (value: string) => void
  kind: BudgetRuleFormKind
  setKind: (kind: BudgetRuleFormKind) => void
  frequency: RecurringFrequency
  setFrequency: (value: RecurringFrequency) => void
  /**
   * The dayKey (e.g. "2026-08-15") of the picked date for a
   * yearly rule. The form extracts the month number from
   * this and sends it as `monthOfYear` to the mutation. The
   * day itself is irrelevant — the engine uses just the
   * month — but keeping a full dayKey lets us use the same
   * `DatePickerField` as the rest of the app and gives the
   * user familiar visual feedback (a real date).
   */
  monthOfYearDayKey: string | undefined
  setMonthOfYearDayKey: (value: string | undefined) => void
  error: string | null
  isSubmitting: boolean
  handleSubmit: () => Promise<boolean>
  resetForm: () => void
}

const INITIAL_STATE = {
  categoryId: undefined as Id<"finance_categories"> | undefined,
  amount: "",
  kind: "fixed" as BudgetRuleFormKind,
  frequency: "monthly" as RecurringFrequency,
  monthOfYearDayKey: undefined as string | undefined,
}

/**
 * Extracts the month number (1-12) from a dayKey
 * ("YYYY-MM-DD"). Returns undefined if the input is not a
 * valid dayKey.
 */
function dayKeyToMonth(dayKey: string | undefined): number | undefined {
  if (!dayKey) return undefined
  const month = Number(dayKey.slice(5, 7))
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined
  return month
}

export function useBudgetRuleForm(
  pillar: FinancePillar,
  preselectedCategoryId?: Id<"finance_categories">,
): UseBudgetRuleFormReturn {
  const userId = useCurrentUserId()

  const [categoryId, setCategoryId] = useState<
    Id<"finance_categories"> | undefined
  >(preselectedCategoryId ?? INITIAL_STATE.categoryId)
  const [amount, setAmount] = useState(INITIAL_STATE.amount)
  const [kind, setKind] = useState<BudgetRuleFormKind>(INITIAL_STATE.kind)
  const [frequency, setFrequency] = useState<RecurringFrequency>(
    INITIAL_STATE.frequency,
  )
  const [monthOfYearDayKey, setMonthOfYearDayKey] = useState<
    string | undefined
  >(INITIAL_STATE.monthOfYearDayKey)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const resetForm = useCallback(() => {
    setCategoryId(preselectedCategoryId ?? INITIAL_STATE.categoryId)
    setAmount(INITIAL_STATE.amount)
    setKind(INITIAL_STATE.kind)
    setFrequency(INITIAL_STATE.frequency)
    setMonthOfYearDayKey(INITIAL_STATE.monthOfYearDayKey)
    setError(null)
  }, [preselectedCategoryId])

  const handleSubmit = useCallback(async () => {
    const parsed = Number.parseFloat(amount.replace(",", "."))
    if (!categoryId) {
      setError("Selecciona una categoría")
      return false
    }
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Importe inválido")
      return false
    }
    if (kind === "fixed" && frequency === "yearly") {
      const month = dayKeyToMonth(monthOfYearDayKey)
      if (month === undefined) {
        setError("Selecciona el mes del año")
        return false
      }
    }
    setIsSubmitting(true)
    setError(null)
    try {
      if (kind === "one_month") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "one_month",
          amount: parsed,
          isActive: true,
          isDeleted: false,
        } as any)
      } else {
        const monthOfYear =
          frequency === "yearly" ? dayKeyToMonth(monthOfYearDayKey) : undefined
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "fixed",
          amount: parsed,
          frequency,
          ...(monthOfYear !== undefined ? { monthOfYear } : {}),
          isActive: true,
          isDeleted: false,
        } as any)
      }
      resetForm()
      return true
    } catch (e) {
      const message = resolveErrorMessage(e)
      setError(message)
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [amount, categoryId, frequency, kind, monthOfYearDayKey, pillar, resetForm, userId])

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
    monthOfYearDayKey,
    setMonthOfYearDayKey,
    error,
    isSubmitting,
    handleSubmit,
    resetForm,
  }
}
