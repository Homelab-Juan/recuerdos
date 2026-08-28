import { useCallback, useEffect, useMemo, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime'
import { categoryRepository } from '@/lib/repositories'
import type { Category } from '@/lib/types/finance'
import { useSwipeableTab } from '@/shared/ui/components'

/**
 * Local-first replacement for the Convex `listCategories` query.
 *
 * Returns `{ categories: Category[] }` — the same shape the Convex
 * query returned (owned + shared, system categories filtered out) —
 * so callers (`TransactionsSheet`, etc.) can swap
 * `useCachedQuery(api['finance/categories'].listCategories, …)`
 * for this hook without changing how they consume the result.
 *
 * Loads ALL categories from local SQLite (without a userId filter),
 * matching the budget engine's `loadCategories` which also loads
 * everything. Shared categories are synced to the local DB by their
 * owner's `userId`, so this gives us the full visible set.
 *
 * Reactivity: uses `useSwipeableTab` (refreshKey + writeCount) so the
 * data refreshes on tab switch and after local writes, matching the
 * local-first reactivity pattern.
 */
export function useFinanceCategories(): {
  categories: Category[] | undefined
  isLoading: boolean
} {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_categories'])
  const runtimeKey = userId
    ? `user:${userId}:finance.categories:v1`
    : 'finance.categories:anonymous:v1'

  const load = useCallback(async () => {
    if (!userId) return undefined
    return categoryRepository.listAll()
  }, [userId])
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['finance_categories', 'share_grants'],
  }), [userId])
  const snapshot = useQueryRuntime<Category[] | undefined>(runtimeKey, load, runtimeOptions)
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
    categories: snapshot?.data,
    isLoading: snapshot?.data === undefined && (snapshot === undefined || snapshot.isRefreshing),
  }
}
