import { useState, useEffect, useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import type { AccountRow } from '@/lib/types/finance'

export function useFinanceSetupStatus() {
  const userId = useCurrentUserId()
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await accountRepository.list(userId)
      setAccounts(data)
    } catch {
      setAccounts([])
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  const accountCount = accounts.length

  return {
    isLoading,
    hasAccounts: accountCount > 0,
    accountCount,
    accounts,
  }
}
