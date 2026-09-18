import { useCurrentUserId } from '@/lib/auth'
import { goalRepository } from '@/lib/repositories'
import { planMonthlyContribution } from '@/lib/repositories/finance/budgetEngine'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import { useSwipeableTab } from '@/shared/ui/components'
import { useEffect, useRef } from 'react'

import type { GoalProgress } from './wealthGoalShared'

export const WEALTH_GOALS_SCOPES = ['finance_goals', 'finance_wealth_allocations', 'share_grants'] as const

export type WealthGoalsRead = {
  goals: GoalProgress[]
}

const EMPTY_GOALS_READ: WealthGoalsRead = { goals: [] }

/**
 * Per-entity read: real goals + their progress (goal allocations) + the
 * pace computation (adapts the pure `planMonthlyContribution` from
 * budgetEngine / goalPace reference math). Narrow scope: only goal + goal
 * allocation writes re-read this entity.
 */
export async function loadWealthGoals(userId: string | null | undefined): Promise<WealthGoalsRead> {
  if (!userId) return EMPTY_GOALS_READ

  const [goalRows, progressRows] = await Promise.all([
    goalRepository.list(userId),
    goalRepository.listWithProgress(userId),
  ])
  const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))

  return {
    goals: goalRows.map((goal) => {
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
    }),
  }
}

export function useWealthGoals() {
  const userId = useCurrentUserId()
  const { refreshKey } = useSwipeableTab([...WEALTH_GOALS_SCOPES])
  const writeCount = useWriteCount([...WEALTH_GOALS_SCOPES])
  const key = userId
    ? `user:${userId}:finance.wealth-goals:v1`
    : 'finance.wealth-goals:anonymous:v1'
  const snapshot = useQueryRuntime<WealthGoalsRead>(
    key,
    () => loadWealthGoals(userId),
    { userId: userId ?? undefined, scopes: [...WEALTH_GOALS_SCOPES] },
  )
  const previousRefreshKey = useRef(refreshKey)
  const previousWriteCount = useRef(writeCount)
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key })
    }
    previousRefreshKey.current = refreshKey
    previousWriteCount.current = writeCount
  }, [key, refreshKey, writeCount])

  return {
    goals: snapshot?.data?.goals ?? [],
    isLoading: snapshot?.data === undefined,
    isRefreshing: Boolean(snapshot?.isRefreshing),
  }
}

export function createWealthGoalsPrewarmJob(userId: string): QueryPrewarmJob<WealthGoalsRead> {
  return {
    key: `user:${userId}:finance.wealth-goals:v1`,
    loader: () => loadWealthGoals(userId),
    options: { userId, scopes: [...WEALTH_GOALS_SCOPES] },
  }
}
