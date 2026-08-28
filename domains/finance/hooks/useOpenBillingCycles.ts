import { useState, useEffect, useCallback, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { useSwipeableTab } from '@/shared/ui/components'
import {
  billingCycleRepository,
  type OpenBillingCycleRow,
} from '@/lib/repositories/finance/billingCycleRepository'
import { createBoundedMemoryCache } from '../utils/memoryCache'

export type { OpenBillingCycleRow }

const cyclesCache = createBoundedMemoryCache<OpenBillingCycleRow[]>(16)

/**
 * Returns the open credit-card billing cycle for each credit
 * account reachable in the active scope. Each credit account has
 * at most one open cycle at a time (the close + reopen flow is
 * atomic). The `amount` field is the denormalized running total
 * maintained by the accumulation hook
 * (convex/finance/cycleAccumulation.ts).
 *
 * Use case: the dashboard's "CRÉDITO" stat. With this hook
 * wired, the stat shows the open cycle's actual running total
 * (e.g. 8 € for a cycle with two transactions of 3 € and 5 €)
 * instead of the legacy "credit card spending this calendar
 * month" field that pre-dated the billing-cycle feature.
 */
export function useOpenBillingCycles() {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring'])
  const [cycles, setCycles] = useState<OpenBillingCycleRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isResolved, setIsResolved] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    if (!userId) { setIsResolved(false); setIsLoading(false); return }
    const cached = cyclesCache.get(userId)
    if (cached !== undefined) { setCycles(cached); setIsResolved(true) }
    setIsLoading(true)
    try {
      const data = await billingCycleRepository.listOpen(userId)
       if (currentRequest !== requestId.current) return
       setCycles(data)
       cyclesCache.set(userId, data)
       setIsResolved(true)
    } catch {
      if (currentRequest === requestId.current) { setCycles([]); setIsResolved(true) }
    } finally {
      if (currentRequest === requestId.current) setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load, refreshKey, writeCount])

  return { cycles, isLoading, isResolved }
}
