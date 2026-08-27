import { useCallback, useEffect, useRef, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository, wealthRepository, transactionRepository } from '@/lib/repositories'
import { planMonthlyContribution } from '@/lib/repositories/finance/budgetEngine'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import type { FinanceGoal } from '@/lib/types/finance'
import type { InvestmentAsset, InvestmentAssetType, InvestmentGroup } from '@/lib/types/wealth'
import type { InvestmentAssetId, InvestmentGroupId } from '@/lib/types/branded'

export type GoalProgress = {
  goal: FinanceGoal
  current: number
  remaining: number
  percent: number
  plannedMonthly: number
  monthsLeft: number
}

export function useWealthManagement() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount([
    'finance_wealth_allocations',
    'finance_investment_groups',
    'finance_investment_assets',
    'finance_goals',
    'finance_transactions',
    'finance_budget_rules',
    'finance_categories',
    'share_grants',
  ])
  const [goals, setGoals] = useState<GoalProgress[]>([])
  const [assets, setAssets] = useState<InvestmentAsset[]>([])
  const [groups, setGroups] = useState<InvestmentGroup[]>([])
  const [assetContributions, setAssetContributions] = useState<Record<string, number>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    setIsRefreshing(true)
    if (!userId) {
      setGoals([]); setAssets([]); setGroups([]); setIsLoading(false)
      if (currentRequest === requestId.current) setIsRefreshing(false)
      return
    }
    try {
      const [goalRows, progressRows, assetRows, groupRows, transactions] = await Promise.all([
        goalRepository.list(userId),
        goalRepository.listWithProgress(userId),
        wealthRepository.listAssets(userId),
        wealthRepository.listGroups(userId),
        transactionRepository.list(userId, undefined, 1000),
      ])
      const allocationMap = await wealthRepository.listAllocationsForTransactions(userId, transactions.map((transaction) => String(transaction.id)))
      const contributions: Record<string, number> = {}
      for (const lines of allocationMap.values()) for (const line of lines) if (line.assetId) contributions[line.assetId] = (contributions[line.assetId] ?? 0) + line.amount
      const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))
      if (currentRequest !== requestId.current) return
      setGoals(goalRows.map((goal) => {
        const current = progress.get(String(goal.id)) ?? 0
        const computation = planMonthlyContribution(goal, current, new Date())
        return {
          goal,
          current,
          remaining: Math.max(0, goal.targetAmount - current),
          percent: goal.targetAmount > 0 ? current / goal.targetAmount * 100 : 0,
          plannedMonthly: computation.plannedMonthly,
          monthsLeft: computation.monthsLeft,
        }
      }))
      setAssets(assetRows); setGroups(groupRows)
      setAssetContributions(contributions)
    } catch (error) {
      console.error('Failed to load wealth data', error)
    } finally {
      if (currentRequest === requestId.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [userId])

  useEffect(() => { void load() }, [load, writeCount])

  const createGroup = useCallback(async (name: string, parentGroupId?: InvestmentGroupId) => {
    if (!userId || !name.trim()) return
    await wealthRepository.createGroup({ userId, name: name.trim(), parentGroupId, isActive: true })
  }, [userId])

  const updateGroup = useCallback(async (id: InvestmentGroupId, patch: { name?: string; parentGroupId?: InvestmentGroupId; isActive?: boolean }) => {
    await wealthRepository.updateGroup(id, patch)
  }, [])

  const deleteGroup = useCallback(async (id: InvestmentGroupId) => {
    await wealthRepository.deleteGroup(id)
  }, [])

  const createAsset = useCallback(async (data: { name: string; assetType: InvestmentAssetType; symbol?: string; provider?: string; parentGroupId?: string }) => {
    if (!userId) return
    await wealthRepository.createAsset({ userId, ...data, parentGroupId: data.parentGroupId as InvestmentGroupId | undefined, isActive: true })
  }, [userId])

  const updateAsset = useCallback(async (id: InvestmentAssetId, patch: Partial<{ name: string; assetType: InvestmentAssetType; symbol?: string; provider?: string; parentGroupId?: InvestmentGroupId; isActive: boolean }>) => {
    await wealthRepository.updateAsset(id, patch)
  }, [])

  const deleteAsset = useCallback(async (id: InvestmentAssetId) => {
    await wealthRepository.deleteAsset(id)
  }, [])

  const deleteGoal = useCallback(async (id: string) => {
    await goalRepository.deleteGoal(id as never)
  }, [])

  return { goals, assets, groups, assetContributions, isLoading, isRefreshing, reload: load, createGroup, updateGroup, deleteGroup, createAsset, updateAsset, deleteAsset, deleteGoal }
}
