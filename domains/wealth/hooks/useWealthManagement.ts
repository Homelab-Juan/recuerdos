import { useCallback, useEffect, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository, wealthRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import type { FinanceGoal } from '@/lib/types/finance'
import type { InvestmentAsset, InvestmentAssetType, InvestmentGroup } from '@/lib/types/wealth'
import type { InvestmentGroupId } from '@/lib/types/branded'

export type GoalProgress = { goal: FinanceGoal; current: number; remaining: number; percent: number }

export function useWealthManagement() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount()
  const [goals, setGoals] = useState<GoalProgress[]>([])
  const [assets, setAssets] = useState<InvestmentAsset[]>([])
  const [groups, setGroups] = useState<InvestmentGroup[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) { setGoals([]); setAssets([]); setGroups([]); setIsLoading(false); return }
    setIsLoading(true)
    const [goalRows, progressRows, assetRows, groupRows] = await Promise.all([
      goalRepository.list(userId),
      goalRepository.listWithProgress(userId),
      wealthRepository.listAssets(userId),
      wealthRepository.listGroups(userId),
    ])
    const progress = new Map(progressRows.map((row) => [row.name, row.currentValue]))
    setGoals(goalRows.map((goal) => {
      const current = progress.get(goal.name) ?? 0
      return { goal, current, remaining: Math.max(0, goal.targetAmount - current), percent: goal.targetAmount > 0 ? current / goal.targetAmount * 100 : 0 }
    }))
    setAssets(assetRows); setGroups(groupRows); setIsLoading(false)
  }, [userId])

  useEffect(() => { void load() }, [load, writeCount])

  const createAsset = useCallback(async (data: { name: string; assetType: InvestmentAssetType; symbol?: string; provider?: string; parentGroupId?: string }) => {
    if (!userId) return
    await wealthRepository.createAsset({ userId, ...data, parentGroupId: data.parentGroupId as InvestmentGroupId | undefined, isActive: true })
  }, [userId])

  return { goals, assets, groups, isLoading, reload: load, createAsset }
}
