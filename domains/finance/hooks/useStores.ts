import { useState, useEffect, useCallback } from 'react'
import { storeRepository } from '@/lib/repositories/finance/storeRepository'
import { useCurrentUserId } from '@/lib/auth'
import { useSwipeableTab } from '@/shared/ui/components'
import type { Store } from '@/lib/types/finance'

export function useStores() {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_stores'])
  const [stores, setStores] = useState<Store[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await storeRepository.list(userId)
      setStores(data)
    } catch {
      setStores([])
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load, refreshKey, writeCount])

  return { stores, isLoading }
}
