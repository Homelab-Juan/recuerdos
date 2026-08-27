import { useState, useEffect, useCallback, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import type { AccountRow } from '@/lib/types/finance'

export function useFinanceSetupStatus() {
  const userId = useCurrentUserId()
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<unknown>()
  const requestId = useRef(0)
  const hasLoaded = useRef(false)

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    if (!userId) return
    setIsLoading(!hasLoaded.current)
    setIsRefreshing(hasLoaded.current)
    setError(undefined)
    try {
      const data = await accountRepository.list(userId)
      if (currentRequest === requestId.current) {
        setAccounts(data)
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

  useEffect(() => { load() }, [load])

  const accountCount = accounts.length

  return {
    isLoading,
    isRefreshing,
    error,
    hasAccounts: accountCount > 0,
    accountCount,
    accounts,
  }
}
