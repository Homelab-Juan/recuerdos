import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useEffect, useState } from "react"

import { useCurrentUserId } from "@/lib/auth"
import { budgetRuleRepository } from "@/lib/repositories/finance/budgetRuleRepository"
import { useSwipeableTab } from "@/shared/ui/components"
import type { Id } from "@/lib/convex/queries"
import type { BudgetRule } from "@/lib/types/finance"
import type { RecurringFrequency } from "./useRecurringForm"

export type FinancePillar = "income" | "expense" | "savings" | "investment"

export type BudgetRuleFormKind = "fixed" | "one_month"

export type EditableRule = {
  ruleId: Id<"finance_budget_rules">
  userId: Id<"users">
  categoryId: Id<"finance_categories">
  pillar: FinancePillar
  kind: "fixed" | "goal" | "one_month"
  amount: number | undefined
  frequency: string | undefined
  goalId: Id<"finance_goals"> | undefined
  monthKey: string | undefined
  monthOfYear: number | undefined
  isActive: boolean
  createdAt: number
}

export type BudgetRuleFormOptions = {
  /** When provided (and non-null) the hook operates in edit mode. */
  ruleId?: Id<"finance_budget_rules"> | null
  /** Category preselected in create mode. */
  preselectedCategoryId?: Id<"finance_categories">
}

export type UseBudgetRuleFormReturn = {
  isEdit: boolean
  pillar: FinancePillar
  /** Edit mode only — the loaded rule (null while loading / create mode). */
  isLoading: boolean
  rule: EditableRule | null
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
   * `DatePickerField` as the rest of the app.
   */
  monthOfYearDayKey: string | undefined
  setMonthOfYearDayKey: (value: string | undefined) => void
  error: string | null
  isSubmitting: boolean
  handleSubmit: () => Promise<boolean>
  /** Edit mode only — archives (deletes) the rule; no-op in create mode. */
  handleArchive: () => Promise<boolean>
  resetForm: () => void
}

const INITIAL_STATE = {
  categoryId: undefined as Id<"finance_categories"> | undefined,
  amount: "",
  kind: "fixed" as BudgetRuleFormKind,
  frequency: "monthly" as RecurringFrequency,
  monthOfYearDayKey: undefined as string | undefined,
}

function dayKeyToMonth(dayKey: string | undefined): number | undefined {
  if (!dayKey) return undefined
  const month = Number(dayKey.slice(5, 7))
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined
  return month
}

function frequencyOrDefault(value: string | undefined): RecurringFrequency {
  switch (value) {
    case "daily":
    case "weekly":
    case "semiMonthly":
    case "monthly":
    case "intervalMonths":
    case "yearly":
    case "intervalYears":
      return value
    default:
      return INITIAL_STATE.frequency
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

function buildDayKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

function toEditableRule(r: BudgetRule, ruleId: string): EditableRule {
  return {
    ruleId: ruleId as unknown as Id<"finance_budget_rules">,
    userId: r.userId as unknown as Id<"users">,
    categoryId: r.categoryId as unknown as Id<"finance_categories">,
    pillar: r.pillar,
    kind: r.kind,
    amount: r.amount,
    frequency: r.frequency,
    goalId: r.goalId as unknown as Id<"finance_goals"> | undefined,
    monthKey: r.monthKey,
    monthOfYear: r.monthOfYear,
    isActive: r.isActive,
    createdAt: r.createdAt,
  }
}

/**
 * The single budget-rule form hook (rebuild finance 02-C): one hook for both
 * the create flow (GlobalCreateFab / year-grid `+`) and the edit flow
 * (BudgetScreen rule popup), folding the former
 * `useBudgetRuleForm` + `useEditBudgetRuleForm` pair.
 *
 * - Create mode (no `ruleId`): `handleSubmit` → `budgetRuleRepository.create`.
 * - Edit mode (`ruleId`): loads the rule via `budgetRuleRepository.getById`,
 *   pre-fills, `handleSubmit` → `budgetRuleRepository.update`, and exposes
 *   `handleArchive` (delete). The read re-runs on `finance_budget_rules`
 *   writes / tab refresh via `useSwipeableTab`.
 *
 * The category is read-only in edit mode (the setter is a no-op); it is the
 * only place a category can be chosen in create mode.
 */
export function useBudgetRuleForm(
  pillar: FinancePillar,
  options: BudgetRuleFormOptions = {},
): UseBudgetRuleFormReturn {
  const { ruleId = null, preselectedCategoryId } = options
  const isEdit = ruleId !== null
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budget_rules'])

  const [rule, setRule] = useState<BudgetRule | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [categoryId, setCategoryIdState] = useState<
    Id<"finance_categories"> | undefined
  >(preselectedCategoryId ?? INITIAL_STATE.categoryId)
  const [amount, setAmount] = useState(INITIAL_STATE.amount)
  const [kind, setKind] = useState<BudgetRuleFormKind>(INITIAL_STATE.kind)
  const [frequency, setFrequency] = useState<RecurringFrequency>(INITIAL_STATE.frequency)
  const [monthOfYearDayKey, setMonthOfYearDayKey] = useState<string | undefined>(
    INITIAL_STATE.monthOfYearDayKey,
  )
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Load the rule (edit mode only) from the local repo.
  useEffect(() => {
    if (!ruleId) {
      setRule(null)
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    budgetRuleRepository.getById(ruleId).then((r) => {
      setRule(r)
      setIsLoading(false)
    }).catch(() => {
      setRule(null)
      setIsLoading(false)
    })
  }, [ruleId, refreshKey, writeCount])

  // Pre-fill the form when the rule loads.
  useEffect(() => {
    if (!rule) return
    setCategoryIdState(rule.categoryId as unknown as Id<"finance_categories">)
    setAmount(rule.amount !== undefined ? String(rule.amount) : "")
    setKind(rule.kind === "one_month" ? "one_month" : "fixed")
    setFrequency(frequencyOrDefault(rule.frequency))
    setError(null)
    if (rule.frequency === "yearly") {
      const month =
        rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1
      const date = new Date(rule.createdAt)
      const year = date.getUTCFullYear()
      setMonthOfYearDayKey(buildDayKey(year, month, 15))
    } else {
      setMonthOfYearDayKey(undefined)
    }
  }, [rule])

  const setCategoryId = useCallback(
    (id: Id<"finance_categories"> | undefined) => {
      if (!isEdit) setCategoryIdState(id)
    },
    [isEdit],
  )

  const resetForm = useCallback(() => {
    if (isEdit && rule) {
      setCategoryIdState(rule.categoryId as unknown as Id<"finance_categories">)
      setAmount(rule.amount !== undefined ? String(rule.amount) : "")
      setKind(rule.kind === "one_month" ? "one_month" : "fixed")
      setFrequency(frequencyOrDefault(rule.frequency))
      setError(null)
      if (rule.frequency === "yearly") {
        const month =
          rule.monthOfYear ?? new Date(rule.createdAt).getUTCMonth() + 1
        const date = new Date(rule.createdAt)
        const year = date.getUTCFullYear()
        setMonthOfYearDayKey(buildDayKey(year, month, 15))
      } else {
        setMonthOfYearDayKey(undefined)
      }
      return
    }
    setCategoryIdState(preselectedCategoryId ?? INITIAL_STATE.categoryId)
    setAmount(INITIAL_STATE.amount)
    setKind(INITIAL_STATE.kind)
    setFrequency(INITIAL_STATE.frequency)
    setMonthOfYearDayKey(INITIAL_STATE.monthOfYearDayKey)
    setError(null)
  }, [isEdit, rule, preselectedCategoryId])

  const handleSubmit = useCallback(async () => {
    if (isEdit) {
      if (!rule) return false
      const parsed = Number.parseFloat(amount.replace(",", "."))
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
          await budgetRuleRepository.update(ruleId as string, {
            amount: parsed,
          } as any)
        } else {
          // Only send monthOfYear when the picked month actually differs
          // from the rule's current value, so an edit of an unrelated field
          // never wipes the stored month.
          const pickedMonth = dayKeyToMonth(monthOfYearDayKey)
          const monthChanged =
            frequency === "yearly" && pickedMonth !== rule.monthOfYear
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await budgetRuleRepository.update(ruleId as string, {
            amount: parsed,
            frequency,
            ...(monthChanged && pickedMonth !== undefined
              ? { monthOfYear: pickedMonth }
              : {}),
          } as any)
        }
        return true
      } catch (e) {
        setError(resolveErrorMessage(e))
        return false
      } finally {
        setIsSubmitting(false)
      }
    }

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
        } as any)
      }
      resetForm()
      return true
    } catch (e) {
      setError(resolveErrorMessage(e))
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [
    amount, categoryId, frequency, isEdit, kind, monthOfYearDayKey, pillar,
    resetForm, rule, ruleId, userId,
  ])

  const handleArchive = useCallback(async () => {
    if (!isEdit || !rule) return false
    setIsSubmitting(true)
    setError(null)
    try {
      await budgetRuleRepository.deleteBudgetRule(ruleId as string)
      return true
    } catch (e) {
      setError(resolveErrorMessage(e))
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [isEdit, rule, ruleId])

  const editableRule = rule ? toEditableRule(rule, ruleId as string) : null

  // Edit mode: the loaded rule's pillar wins (the modal renders the
  // kind/frequency sections off it); create mode: the caller's pillar.
  const resolvedPillar = isEdit ? (rule?.pillar ?? pillar) : pillar

  return {
    isEdit,
    pillar: resolvedPillar,
    isLoading: isEdit && isLoading,
    rule: editableRule,
    categoryId:
      categoryId ??
      (rule?.categoryId as unknown as Id<"finance_categories"> | undefined),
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
    handleArchive,
    resetForm,
  }
}
