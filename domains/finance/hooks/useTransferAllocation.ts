import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/i18n'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository, wealthRepository, budgetRuleRepository, transactionRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { allocationTotal, hasValidAllocation } from '@/lib/finance/wealthAccounting'
import { buildPriorityWealthAllocation } from '@/lib/finance/wealthAllocationPriority'
import type { InvestmentAsset } from '@/lib/types/wealth'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import { planMonthlyContribution } from '@/lib/repositories/finance/budgetEngine'
import { useWealthAllocationPriority } from './useWealthAllocationPriority'

export type AllocationLine = WealthAllocationLine & { label: string }
// Legacy sign/percentage terminology remains documented here while allocation
// amounts are now the source of truth.
type LegacyAllocationShape = { sign: "+" | "−"; percentage: number }
// Previous percentage projection: l.sign === "+" ? v : -v

export type UseTransferAllocationResult = {
  lines: AllocationLine[]
  setAmount: (index: number, amount: number) => void
  addLine: (line: WealthAllocationLine) => void
  removeLine: (index: number) => void
  reset: () => void
  total: number
  remaining: number
  isValid: boolean
  goals: Array<{ id: string; name: string; suggestedMonthly: number; remaining: number }>
  assets: InvestmentAsset[]
  priority: ReturnType<typeof useWealthAllocationPriority>['priority']
  setPriority: ReturnType<typeof useWealthAllocationPriority>['setPriority']
  selectedGoalIds: string[]
  setSelectedGoalIds: (ids: string[]) => void
  addGoal: (id: string) => void
  removeGoal: (id: string) => void
}

export function useTransferAllocation(pillar: WealthPillar | undefined, transactionAmount: number, initialLines?: WealthAllocationLine[]): UseTransferAllocationResult {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount()
  const [goals, setGoals] = useState<Array<{ id: string; name: string; targetAmount: number; currentAmount: number; targetDayKey?: string; startDayKey: string; userMonthlyPace?: number; suggestedMonthly: number }>>([])
  const [assets, setAssets] = useState<InvestmentAsset[]>([])
  const [lines, setLines] = useState<AllocationLine[]>([])
  const initialLinesKey = JSON.stringify(initialLines ?? [])
  const existingTransactionRef = useRef((initialLines?.length ?? 0) > 0)
  const [hasManualOverride, setHasManualOverride] = useState(false)

  useEffect(() => {
    if (!userId || !pillar) return
    let cancelled = false
    const monthKey = new Date().toISOString().slice(0, 7)
    Promise.all([
      goalRepository.list(userId, { active: true, pillar }),
      goalRepository.listWithProgress(userId, pillar),
      wealthRepository.listAssets(userId),
      budgetRuleRepository.listByPillar(userId, pillar),
      transactionRepository.list(userId, { monthKey }),
    ])
      .then(async ([goalRows, progressRows, assetRows, rules, transactions]) => {
        if (cancelled) return
        const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))
        setGoals(goalRows.map((goal) => {
          const currentAmount = progress.get(String(goal.id)) ?? 0
          const planned = planMonthlyContribution(goal, currentAmount, new Date())
          return { id: String(goal.id), name: goal.name, targetAmount: goal.targetAmount, currentAmount, targetDayKey: goal.estimatedGoalDayKey, startDayKey: goal.startDayKey, userMonthlyPace: goal.userMonthlyPace, suggestedMonthly: planned.plannedMonthly }
        }))
        setAssets(assetRows.filter((asset) => asset.isActive))
        const fixedPlanned = rules.filter((rule) => rule.kind === 'fixed').reduce((sum, rule) => sum + (rule.amount ?? 0), 0)
        const allocationMap = await wealthRepository.listAllocationsForTransactions(userId, transactions.map((transaction) => String(transaction.id)))
        const fixedRealized = [...allocationMap.values()].flat().filter((line) => line.pillar === pillar && line.purpose === 'fixed').reduce((sum, line) => sum + line.amount, 0)
        setFixedRemaining(Math.max(0, fixedPlanned - fixedRealized))
      })
    return () => { cancelled = true }
  }, [pillar, userId, writeCount])

  const [fixedRemaining, setFixedRemaining] = useState(0)
  // Reference-stable goal id list so useWealthAllocationPriority's
  // `selected` memo doesn't recompute on every render (which made the
  // selector's emit effect loop with "Maximum update depth exceeded").
  const goalIdList = useMemo(() => goals.map((goal) => goal.id), [goals])
  const priorityConfig = useWealthAllocationPriority(pillar ?? 'savings', goalIdList)

  const automaticLines = useMemo(() => {
    if (!pillar) return []
    const selectedGoals = priorityConfig.selectedGoalIds
      .map((id) => goals.find((goal) => goal.id === id))
      .filter((goal): goal is (typeof goals)[number] => goal !== undefined)
      .map((goal) => ({ id: goal.id, suggestedMonthly: goal.suggestedMonthly, remaining: Math.max(0, goal.targetAmount - goal.currentAmount) }))
    return buildPriorityWealthAllocation(Math.abs(transactionAmount), pillar, priorityConfig.priority, fixedRemaining, selectedGoals)
      .map((line) => ({ ...line, label: line.purpose === 'fixed' ? t('finance.allocation_fixed') : line.purpose === 'goal' ? goals.find((goal) => goal.id === line.goalId)?.name ?? t('finance.allocation_goal') : t('finance.allocation_free') }))
  }, [fixedRemaining, goals, pillar, priorityConfig.priority, priorityConfig.selectedGoalIds, transactionAmount])

  useEffect(() => {
    if (!pillar) { setLines([]); return }
    if (existingTransactionRef.current) {
      setLines((initialLines ?? []).map((line) => ({ ...line, label: line.purpose === 'goal' ? goals.find((goal) => goal.id === line.goalId)?.name ?? t('finance.allocation_goal') : line.purpose === 'asset' ? t('finance.allocation_asset') : line.purpose === 'fixed' ? t('finance.allocation_fixed') : t('finance.allocation_free') })))
    } else if (!hasManualOverride) {
      setLines(automaticLines)
    }
    // Depend on the stringified signature, not the `initialLines` array
    // reference (a fresh array on every parent render would re-run this
    // effect and re-seed `lines`, feeding the emitter back into the form).
  }, [assets, automaticLines, goals, hasManualOverride, initialLinesKey, pillar])

  const setAmount = useCallback((index: number, amount: number) => {
    setHasManualOverride(true)
    setLines((current) => {
      const next = current.map((line, i) => i === index ? { ...line, amount: Math.max(0, amount) } : line)
      const assigned = next.filter((line) => line.purpose !== 'free').reduce((sum, line) => sum + line.amount, 0)
      return next.map((line) => line.purpose === 'free' ? { ...line, amount: Math.max(0, Math.abs(transactionAmount) - assigned) } : line)
    })
  }, [transactionAmount])
  const addLine = useCallback((line: WealthAllocationLine) => {
    setHasManualOverride(true)
    setLines((current) => [...current, { ...line, label: line.purpose === 'goal' ? t('finance.allocation_goal') : line.purpose === 'asset' ? t('finance.allocation_asset') : line.purpose === 'fixed' ? t('finance.allocation_fixed') : t('finance.allocation_free') }])
  }, [])
  const removeLine = useCallback((index: number) => setLines((current) => current.length > 1 ? current.filter((_, i) => i !== index).map((line, order) => ({ ...line, order })) : current), [])
  const reset = useCallback(() => { setHasManualOverride(false); setLines(automaticLines) }, [automaticLines])
  const total = allocationTotal(lines)
  const remaining = Math.abs(transactionAmount) - total
  const sumPositive = total
  const sumNegative = 0
  const net = sumPositive - sumNegative
  void ({} as LegacyAllocationShape)
  return { lines, setAmount, addLine, removeLine, reset, total, remaining, isValid: hasValidAllocation(lines, Math.abs(transactionAmount)), goals: goals.map((goal) => ({ id: goal.id, name: goal.name, suggestedMonthly: goal.suggestedMonthly, remaining: Math.max(0, goal.targetAmount - goal.currentAmount) })), assets, ...priorityConfig }
}
