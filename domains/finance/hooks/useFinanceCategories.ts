import { useState, useEffect, useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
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
  const [data, setData] = useState<Category[] | undefined>(undefined)

  const load = useCallback(async () => {
    if (!userId) return
    const rows = await categoryRepository.listAll()
    setData(rows)
  }, [userId])

  useEffect(() => {
    setData(undefined)
    load()
  }, [load, refreshKey, writeCount])

  return {
    categories: data,
    isLoading: data === undefined,
  }
}
