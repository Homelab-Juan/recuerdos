import { useCallback, useEffect, useMemo, useState } from 'react'
import { t } from '@/i18n'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository } from '@/lib/repositories'
import { emergencyFundRepository, wealthRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { hasValidWithdrawalAllocation, withdrawalTotal } from '@/lib/finance/wealthAccounting'
import { availableForFund } from '@/lib/finance/reserveLedger'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import { useWealthAllocationPriority } from './useWealthAllocationPriority'

export type ReserveSource = {
  id: string
  name: string
  available: number
}

export type FundSourceLine = WealthAllocationLine & { label: string }

export type UseFundsSourceResult = {
  lines: FundSourceLine[]
  setAmount: (index: number, amount: number) => void
  reset: () => void
  total: number
  remaining: number
  isValid: boolean
  goals: Array<{ id: string; name: string; available: number }>
  goalLimits: Record<string, number>
  selectedGoalIds: string[]
  setSelectedGoalIds: (ids: string[]) => void
  addGoal: (id: string) => void
  selectAllGoals: () => void
  removeGoal: (id: string) => void
}

/**
 * Withdrawal-side ("Origen de fondos") of a savings outflow.
 *
 * The user splits the withdrawal across selected source goals and
 * general savings (`Libre`), which read-only absorbs the remainder.
 * Goal amounts are hard-clamped to the goal's current available
 * balance. All emitted lines carry negative amounts.
 */
export function useFundsSource(pillar: WealthPillar, transactionAmount: number, initialLines?: WealthAllocationLine[]): UseFundsSourceResult {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['finance_goals', 'finance_budget_rules', 'finance_transactions', 'finance_wealth_allocations', 'finance_emergency_funds', 'finance_emergency_fund_allocations'])
  const [goals, setGoals] = useState<Array<{ id: string; name: string; available: number }>>([])
  const [reserves, setReserves] = useState<ReserveSource[]>([])
  const [amountsByGoal, setAmountsByGoal] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {}
    for (const line of initialLines ?? []) {
      if (line.purpose === 'goal' && line.goalId) initial[line.goalId] = Math.max(0, -line.amount)
    }
    return initial
  })

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    Promise.all([
      goalRepository.list(userId, { active: true, pillar }),
      goalRepository.listWithProgress(userId, pillar),
      emergencyFundRepository.list(userId),
    ]).then(async ([goalRows, progressRows, funds]) => {
      if (cancelled) return
      const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))
      setGoals(goalRows.map((goal) => ({
        id: String(goal.id),
        name: goal.name,
        available: Math.max(0, progress.get(String(goal.id)) ?? 0),
      })))
      // Tied-reserve policy (decision #4): only ACTIVE reserves of the
      // emergency kind are presented as withdrawal sources, each capped at
      // its own totalAllocated. Provisioning reserves are never listed here
      // (no picker entry, no priority slot) — their only sanctioned door is
      // the dedicated emergency-withdrawal flow (Phase C).
      const activeReserves = pillar === 'savings'
        ? funds.filter((fund) => fund.isActive && fund.kind === 'emergency')
        : []
      const reserveLines = await wealthRepository.listReserveLedgerLines(userId, activeReserves.map((fund) => String(fund.id)))
      if (cancelled) return
      setReserves(activeReserves.map((fund) => ({
        id: String(fund.id),
        name: fund.name,
        available: availableForFund(fund, reserveLines),
      })))
    })
    return () => { cancelled = true }
  }, [pillar, userId, writeCount])

  // The goal id list must be reference-stable across renders, otherwise
  // useWealthAllocationPriority's `selected` memo recomputes on every
  // render and the selector's emit effect loops (Maximum update depth).
  const goalIdList = useMemo(() => goals.map((goal) => goal.id), [goals])
  const priorityConfig = useWealthAllocationPriority(pillar, goalIdList)
  const goalLimits = useMemo(() => ({
    ...Object.fromEntries(goals.map((goal) => [goal.id, goal.available])),
    ...Object.fromEntries(reserves.map((reserve) => [reserve.id, reserve.available])),
  }), [reserves, goals])

  const goalLines = useMemo<FundSourceLine[]>(() => {
    const selected = priorityConfig.selectedGoalIds
      .map((id) => goals.find((goal) => goal.id === id))
      .filter((goal): goal is (typeof goals)[number] => goal !== undefined)
    return selected.map((goal, index) => ({
      pillar,
      purpose: 'goal',
      goalId: goal.id,
      amount: -(amountsByGoal[goal.id] ?? 0),
      order: index,
      label: goal.name,
    }))
  }, [amountsByGoal, goals, pillar, priorityConfig.selectedGoalIds])

  const reserveLines = useMemo<FundSourceLine[]>(() => reserves.map((reserve, index) => ({
    pillar,
    purpose: 'emergency_fund',
    amount: -(amountsByGoal[reserve.id] ?? 0),
    order: index,
    label: reserve.name,
    reserveId: reserve.id,
  } as FundSourceLine)), [amountsByGoal, reserves, pillar])

  const sourceLines = useMemo(() => [...reserveLines, ...goalLines], [reserveLines, goalLines])

  // The flyweight `free` line must keep a stable reference so the selector's
  // emit effect doesn't fire on every render.
  const free = useMemo<FundSourceLine>(() => ({
    pillar,
    purpose: 'free',
    amount: -(Math.max(0, Math.abs(transactionAmount) - withdrawalTotal(sourceLines))),
    order: sourceLines.length,
    label: t('finance.funds_source_general'),
  }), [pillar, sourceLines, transactionAmount])

  const setAmount = useCallback((index: number, amount: number) => {
    const source = sourceLines[index]
    const sourceId = source?.goalId ?? source?.reserveId
    if (!sourceId) return
    const limit = goalLimits[sourceId] ?? 0
    setAmountsByGoal((prev) => ({ ...prev, [sourceId]: Math.min(Math.max(0, amount), limit) }))
  }, [goalLimits, sourceLines])

  const addGoal = useCallback((id: string) => {
    priorityConfig.addGoal(id)
    setAmountsByGoal((prev) => (prev[id] !== undefined ? prev : { ...prev, [id]: 0 }))
  }, [priorityConfig])

  const selectAllGoals = useCallback(() => {
    priorityConfig.setSelectedGoalIds(goals.map((goal) => goal.id))
  }, [goals, priorityConfig])

  const removeGoal = useCallback((id: string) => {
    priorityConfig.removeGoal(id)
    setAmountsByGoal((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [priorityConfig])

  const lines = useMemo(() => [...sourceLines, free], [sourceLines, free])
  const total = withdrawalTotal(lines)
  const remaining = Math.abs(transactionAmount) - total

  const isValid = useMemo(() => {
    if (!hasValidWithdrawalAllocation(lines, Math.abs(transactionAmount))) return false
    return sourceLines.every((line) => (line.amount ?? 0) >= -(goalLimits[line.goalId ?? line.reserveId ?? ''] ?? 0))
  }, [goalLimits, lines, sourceLines, transactionAmount])

  const reset = useCallback(() => {
    setAmountsByGoal({})
    priorityConfig.setSelectedGoalIds(priorityConfig.selectedGoalIds.slice())
  }, [priorityConfig])

  return {
    lines,
    setAmount,
    reset,
    total,
    remaining,
    isValid,
    goals,
    goalLimits,
    selectedGoalIds: priorityConfig.selectedGoalIds,
    setSelectedGoalIds: priorityConfig.setSelectedGoalIds,
    addGoal,
    selectAllGoals,
    removeGoal,
  }
}
