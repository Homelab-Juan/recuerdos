import { useCallback, useEffect, useMemo, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime'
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
  const runtimeKey = userId
    ? `user:${userId}:finance.recurring-status:${monthKey ?? 'all'}:v1`
    : `finance.recurring-status:${monthKey ?? 'all'}:anonymous:v1`

  const load = useCallback(async () => {
    if (!userId) return undefined
    return recurringRepository.listRecurringStatus(userId, monthKey)
  }, [userId, monthKey])
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['finance_recurring', 'finance_transactions', 'share_grants'],
  }), [userId])
  const snapshot = useQueryRuntime<{ recurring: RecurringStatusRow[] } | undefined>(runtimeKey, load, runtimeOptions)
  const previousRefreshKey = useRef(refreshKey)
  const previousWriteCount = useRef(writeCount)

  useEffect(() => {
    const refreshChanged = previousRefreshKey.current !== refreshKey
    const writeChanged = previousWriteCount.current !== writeCount
    if (refreshChanged || writeChanged) {
      queryRuntime.invalidate({ key: runtimeKey })
    }
    previousRefreshKey.current = refreshKey
    previousWriteCount.current = writeCount
  }, [refreshKey, runtimeKey, writeCount])

  return {
    recurring: snapshot?.data?.recurring,
    isLoading: snapshot?.data === undefined && (snapshot === undefined || snapshot.isRefreshing),
  }
}
