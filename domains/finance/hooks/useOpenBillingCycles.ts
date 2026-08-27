import { useState, useEffect, useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { useSwipeableTab } from '@/shared/ui/components'
import {
  billingCycleRepository,
  type OpenBillingCycleRow,
} from '@/lib/repositories/finance/billingCycleRepository'

export type { OpenBillingCycleRow }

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

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await billingCycleRepository.listOpen(userId)
      setCycles(data)
    } catch {
      setCycles([])
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load, refreshKey, writeCount])

  return { cycles, isLoading }
}
