import { useCurrentUserId } from '@/lib/auth'
import { wealthRepository, transactionRepository, accountRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import { useSwipeableTab } from '@/shared/ui/components'
import { useEffect, useRef } from 'react'

import type { InvestmentAsset, InvestmentGroup } from '@/lib/types/wealth'

export const WEALTH_INVESTMENTS_SCOPES = ['finance_investment_groups', 'finance_investment_assets', 'finance_wealth_allocations', 'finance_accounts', 'share_grants'] as const

export type WealthInvestmentsRead = {
  assets: InvestmentAsset[]
  groups: InvestmentGroup[]
  assetContributions: Record<string, number>
  investmentAccountsTotal: number
}

const EMPTY_INVESTMENTS_READ: WealthInvestmentsRead = {
  assets: [],
  groups: [],
  assetContributions: {},
  investmentAccountsTotal: 0,
}

/**
 * Per-entity read: investment groups + assets + per-asset contributions
 * (transaction allocation lines) + the investment-typed account total.
 * Narrow scope: only investment + allocation + account writes re-read this
 * entity.
 */
export async function loadWealthInvestments(userId: string | null | undefined): Promise<WealthInvestmentsRead> {
  if (!userId) return EMPTY_INVESTMENTS_READ

  const [assetRows, groupRows, transactions, accountRows] = await Promise.all([
    wealthRepository.listAssets(userId),
    wealthRepository.listGroups(userId),
    transactionRepository.list(userId, undefined, 1000),
    accountRepository.list(userId),
  ])
  const allocationMap = await wealthRepository.listAllocationsForTransactions(
    userId,
    transactions.map((transaction) => String(transaction.id)),
  )
  const contributions: Record<string, number> = {}
  for (const lines of allocationMap.values()) {
    for (const line of lines) {
      if (line.assetId) contributions[line.assetId] = (contributions[line.assetId] ?? 0) + line.amount
    }
  }

  return {
    assets: assetRows,
    groups: groupRows,
    assetContributions: contributions,
    investmentAccountsTotal: accountRows
      .filter((account) => account.type === 'investment')
      .reduce((sum, account) => sum + account.currentBalance, 0),
  }
}

export function useWealthInvestments() {
  const userId = useCurrentUserId()
  const { refreshKey } = useSwipeableTab([...WEALTH_INVESTMENTS_SCOPES])
  const writeCount = useWriteCount([...WEALTH_INVESTMENTS_SCOPES])
  const key = userId
    ? `user:${userId}:finance.wealth-investments:v1`
    : 'finance.wealth-investments:anonymous:v1'
  const snapshot = useQueryRuntime<WealthInvestmentsRead>(
    key,
    () => loadWealthInvestments(userId),
    { userId: userId ?? undefined, scopes: [...WEALTH_INVESTMENTS_SCOPES] },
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
    assets: snapshot?.data?.assets ?? [],
    groups: snapshot?.data?.groups ?? [],
    assetContributions: snapshot?.data?.assetContributions ?? {},
    investmentAccountsTotal: snapshot?.data?.investmentAccountsTotal ?? 0,
    isLoading: snapshot?.data === undefined,
    isRefreshing: Boolean(snapshot?.isRefreshing),
  }
}

export function createWealthInvestmentsPrewarmJob(userId: string): QueryPrewarmJob<WealthInvestmentsRead> {
  return {
    key: `user:${userId}:finance.wealth-investments:v1`,
    loader: () => loadWealthInvestments(userId),
    options: { userId, scopes: [...WEALTH_INVESTMENTS_SCOPES] },
  }
}
