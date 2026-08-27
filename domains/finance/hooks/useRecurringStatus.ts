import { useState, useEffect, useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { recurringRepository, type RecurringStatusRow } from '@/lib/repositories/finance/recurringRepository'
import { useSwipeableTab } from '@/shared/ui/components'

/**
 * Local-first replacement for the Convex `listRecurring` query.
 *
 * Returns `{ recurring: RecurringStatusRow[] }` — the same shape the
 * Convex query returned — so callers (`BubbleCanvas`, `PillarListView`,
 * `TransactionsSheet`) can swap `useCachedQuery(api['finance/recurring'].listRecurring, …)`
 * for this hook without changing how they consume the result.
 *
 * Loads recurring from local SQLite (own + shared-account recurring)
 * and, when `monthKey` is provided, computes `actualAmount` for each
 * recurring by summing transactions linked to it in that month.
 *
 * Reactivity: uses `useSwipeableTab` (refreshKey + writeCount) so the
 * data refreshes on tab switch and after local writes, matching the
 * local-first reactivity pattern.
 */
export function useRecurringStatus(monthKey?: string): {
  recurring: RecurringStatusRow[] | undefined
  isLoading: boolean
} {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring', 'finance_transactions', 'share_grants'])
  const [data, setData] = useState<{ recurring: RecurringStatusRow[] } | undefined>(undefined)

  const load = useCallback(async () => {
    if (!userId) return
    const result = await recurringRepository.listRecurringStatus(userId, monthKey)
    setData(result)
  }, [userId, monthKey])

  useEffect(() => {
    setData(undefined)
    load()
  }, [load, refreshKey, writeCount])

  return {
    recurring: data?.recurring,
    isLoading: data === undefined,
  }
}
