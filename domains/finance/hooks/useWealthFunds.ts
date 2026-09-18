import { useCurrentUserId } from '@/lib/auth'
import { emergencyFundRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import { useSwipeableTab } from '@/shared/ui/components'
import { useEffect, useRef } from 'react'

import type { ReserveSummary } from '@/lib/types/finance'

export const WEALTH_FUNDS_SCOPES = ['finance_emergency_funds', 'finance_emergency_fund_allocations', 'share_grants'] as const

export type WealthFundsRead = {
  reserves: ReserveSummary[]
  reservesAllocated: number
}

const EMPTY_FUNDS_READ: WealthFundsRead = { reserves: [], reservesAllocated: 0 }

/**
 * Per-entity read: active emergency/sinking funds + their account
 * allocations (ReserveSummary per reserve). Narrow scope: only fund + fund
 * allocation writes re-read this entity.
 */
export async function loadWealthFunds(userId: string | null | undefined): Promise<WealthFundsRead> {
  if (!userId) return EMPTY_FUNDS_READ

  const funds = await emergencyFundRepository.list(userId)
  const reserves = funds.filter((fund) => fund.isActive)
  const reservesAllocations = await Promise.all(
    reserves.map((reserve) => emergencyFundRepository.listAllocations(userId, reserve.id)),
  )
  const reserveSummaries: ReserveSummary[] = reserves.map((reserve, index) => ({
    fund: reserve,
    allocations: reservesAllocations[index],
    availableToAllocate: Math.max(0, reserve.targetAmount - reserve.totalAllocated),
  }))

  return {
    reserves: reserveSummaries,
    reservesAllocated: reserves.reduce((sum, reserve) => sum + reserve.totalAllocated, 0),
  }
}

export function useWealthFunds() {
  const userId = useCurrentUserId()
  const { refreshKey } = useSwipeableTab([...WEALTH_FUNDS_SCOPES])
  const writeCount = useWriteCount([...WEALTH_FUNDS_SCOPES])
  const key = userId
    ? `user:${userId}:finance.wealth-funds:v1`
    : 'finance.wealth-funds:anonymous:v1'
  const snapshot = useQueryRuntime<WealthFundsRead>(
    key,
    () => loadWealthFunds(userId),
    { userId: userId ?? undefined, scopes: [...WEALTH_FUNDS_SCOPES] },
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
    reserves: snapshot?.data?.reserves ?? [],
    reservesAllocated: snapshot?.data?.reservesAllocated ?? 0,
    isLoading: snapshot?.data === undefined,
    isRefreshing: Boolean(snapshot?.isRefreshing),
  }
}

export function createWealthFundsPrewarmJob(userId: string): QueryPrewarmJob<WealthFundsRead> {
  return {
    key: `user:${userId}:finance.wealth-funds:v1`,
    loader: () => loadWealthFunds(userId),
    options: { userId, scopes: [...WEALTH_FUNDS_SCOPES] },
  }
}
