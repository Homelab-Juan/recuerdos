import { useState, useEffect, useCallback, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import type { AccountRow } from '@/lib/types/finance'

export function useFinanceSetupStatus() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['finance_accounts', 'share_grants'])
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<unknown>()
  const [hasAccounts, setHasAccounts] = useState<boolean | undefined>(undefined)
  const requestId = useRef(0)
  const hasLoaded = useRef(false)

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    if (!userId) {
      setAccounts([])
      setHasAccounts(undefined)
      setError(undefined)
      setIsLoading(false)
      setIsRefreshing(false)
      hasLoaded.current = false
      return
    }
    setIsLoading(!hasLoaded.current)
    setIsRefreshing(hasLoaded.current)
    setError(undefined)
    try {
      const data = await accountRepository.list(userId)
      if (currentRequest === requestId.current) {
        setAccounts(data)
        setHasAccounts(data.length > 0)
        hasLoaded.current = true
      }
    } catch (e) {
      if (currentRequest === requestId.current) setError(e)
    } finally {
      if (currentRequest === requestId.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [userId])

  useEffect(() => { load() }, [load, writeCount])

  const accountCount = accounts.length

  return {
    isLoading,
    isRefreshing,
    error,
    hasAccounts,
    isResolved: hasAccounts !== undefined && !error,
    accountCount,
    accounts,
  }
}
