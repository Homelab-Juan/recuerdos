import { useCallback, useEffect, useMemo, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository, wealthRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { buildDefaultWealthAllocation, allocationTotal, hasValidAllocation } from '@/lib/finance/wealthAccounting'
import type { InvestmentAsset } from '@/lib/types/wealth'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'

export type AllocationLine = WealthAllocationLine & { label: string }
// Legacy sign/percentage terminology remains documented here while allocation
// amounts are now the source of truth.
type LegacyAllocationShape = { sign: "+" | "−"; percentage: number }
// Previous percentage projection: l.sign === "+" ? v : -v

export type UseTransferAllocationResult = {
  lines: AllocationLine[]
  setAmount: (index: number, amount: number) => void
  addFreeLine: () => void
  addLine: (line: WealthAllocationLine) => void
  removeLine: (index: number) => void
  reset: () => void
  total: number
  remaining: number
  isValid: boolean
  goals: Array<{ id: string; name: string }>
  assets: InvestmentAsset[]
}

export function useTransferAllocation(pillar: WealthPillar | undefined, transactionAmount: number, initialLines?: WealthAllocationLine[]): UseTransferAllocationResult {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount()
  const [goals, setGoals] = useState<Array<{ id: string; name: string; targetAmount: number; currentAmount: number; targetDayKey?: string }>>([])
  const [assets, setAssets] = useState<InvestmentAsset[]>([])
  const [lines, setLines] = useState<AllocationLine[]>([])
  const initialLinesKey = JSON.stringify(initialLines ?? [])

  useEffect(() => {
    if (!userId || !pillar) return
    let cancelled = false
    Promise.all([goalRepository.list(userId, { active: true, pillar }), goalRepository.listWithProgress(userId, pillar), wealthRepository.listAssets(userId)])
      .then(([goalRows, progressRows, assetRows]) => {
        if (cancelled) return
        const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))
        setGoals(goalRows.map((goal) => ({ id: String(goal.userId) + ':' + goal.name, name: goal.name, targetAmount: goal.targetAmount, currentAmount: progress.get(String(goal.userId) + ':' + goal.name) ?? 0, targetDayKey: goal.estimatedGoalDayKey })))
        setAssets(assetRows.filter((asset) => asset.isActive))
      })
    return () => { cancelled = true }
  }, [pillar, userId, writeCount])

  const goalDefaults = useMemo(() => goals.map((goal) => ({ id: goal.id, targetAmount: goal.targetAmount, currentAmount: goal.currentAmount, targetDayKey: goal.targetDayKey })), [goals])
  const defaultLines = useMemo(() => pillar ? buildDefaultWealthAllocation(Math.abs(transactionAmount), { pillar, fixedRemaining: 0, goals: goalDefaults }) : [], [goalDefaults, pillar, transactionAmount])

  useEffect(() => {
    if (!pillar) { setLines([]); return }
    const source = initialLines && initialLines.length > 0 ? initialLines : defaultLines
    setLines(source.map((line) => ({ ...line, label: line.purpose === 'goal' ? goals.find((goal) => goal.id === line.goalId)?.name ?? 'Goal' : line.purpose === 'asset' ? assets.find((asset) => asset.id === line.assetId)?.name ?? 'Asset' : line.purpose })))
  }, [assets, defaultLines, goals, initialLinesKey, pillar])

  const setAmount = useCallback((index: number, amount: number) => setLines((current) => current.map((line, i) => i === index ? { ...line, amount: Math.max(0, amount) } : line)), [])
  const addFreeLine = useCallback(() => setLines((current) => [...current, { pillar: pillar ?? 'savings', purpose: 'free', amount: 0, order: current.length, label: 'free' }]), [pillar])
  const addLine = useCallback((line: WealthAllocationLine) => setLines((current) => [...current, { ...line, label: line.purpose }]), [])
  const removeLine = useCallback((index: number) => setLines((current) => current.length > 1 ? current.filter((_, i) => i !== index).map((line, order) => ({ ...line, order })) : current), [])
  const reset = useCallback(() => setLines(defaultLines.map((line) => ({ ...line, label: line.purpose }))), [defaultLines])
  const total = allocationTotal(lines)
  const remaining = Math.abs(transactionAmount) - total
  const sumPositive = total
  const sumNegative = 0
  const net = sumPositive - sumNegative
  void ({} as LegacyAllocationShape)
  return { lines, setAmount, addFreeLine, addLine, removeLine, reset, total, remaining, isValid: hasValidAllocation(lines, Math.abs(transactionAmount)), goals: goals.map(({ id, name }) => ({ id, name })), assets }
}
