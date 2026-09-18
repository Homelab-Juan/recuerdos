import { useEffect, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime'
import type { AccountRow } from '@/lib/types/finance'

export const FINANCE_SETUP_SCOPES = ['finance_accounts', 'share_grants'] as const

export type FinanceSetupStatusRead = {
  accounts: AccountRow[]
  hasAccounts: boolean
}

const EMPTY_SETUP_READ: FinanceSetupStatusRead = { accounts: [], hasAccounts: false }

export async function loadFinanceSetupStatus(userId: string | null | undefined): Promise<FinanceSetupStatusRead> {
  if (!userId) return EMPTY_SETUP_READ
  const accounts = await accountRepository.list(userId)
  return { accounts, hasAccounts: accounts.length > 0 }
}

/**
 * useFinanceSetupStatus — slim setup read: does the user have any finance
 * accounts yet? Single query-runtime read over the accounts entity (narrow
 * scope: account + share-grant writes).
 */
export function useFinanceSetupStatus() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount([...FINANCE_SETUP_SCOPES])
  const key = userId
    ? `user:${userId}:finance.setup-status:v1`
    : 'finance.setup-status:anonymous:v1'
  const snapshot = useQueryRuntime<FinanceSetupStatusRead>(
    key,
    () => loadFinanceSetupStatus(userId),
    { userId: userId ?? undefined, scopes: [...FINANCE_SETUP_SCOPES] },
  )
  const previousWriteCount = useRef(writeCount)
  useEffect(() => {
    if (previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key })
    }
    previousWriteCount.current = writeCount
  }, [key, writeCount])

  const data = snapshot?.data
  return {
    accounts: data?.accounts ?? [],
    hasAccounts: data?.hasAccounts,
    isResolved: data !== undefined,
    accountCount: data?.accounts.length ?? 0,
    isLoading: data === undefined,
    isRefreshing: Boolean(snapshot?.isRefreshing),
  }
}
