import { useCallback, useEffect, useMemo, useRef } from 'react'
import { storeRepository } from '@/lib/repositories/finance/storeRepository'
import { useCurrentUserId } from '@/lib/auth'
import { useSwipeableTab } from '@/shared/ui/components'
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime'
import type { Store } from '@/lib/types/finance'

export function useStores() {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_stores'])
  const runtimeKey = userId
    ? `user:${userId}:finance.stores:v1`
    : 'finance.stores:anonymous:v1'
  const load = useCallback(() => {
    if (!userId) return Promise.resolve([] as Store[])
    return storeRepository.list(userId).catch(() => [])
  }, [userId])
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['finance_stores', 'share_grants'],
  }), [userId])
  const snapshot = useQueryRuntime<Store[]>(runtimeKey, load, runtimeOptions)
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
    stores: snapshot?.data ?? [],
    isLoading: snapshot?.data === undefined && (snapshot === undefined || snapshot.isRefreshing),
  }
}
