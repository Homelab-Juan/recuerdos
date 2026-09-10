import { useCallback, useEffect, useState } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { api, type Id, useConvexMutation } from '@/lib/convex/mutations'
import { billingCycleRepository } from '@/lib/repositories/finance/billingCycleRepository'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { getSyncEngine } from '@/lib/sync/SyncEngine'

/**
 * Local-first hook for the Accounts screen's "Repair billing cycle" action.
 *
 * Reads open-cycle status from local SQLite (the sync engine pulls the
 * server-created billing-cycle rows down), and triggers the owner-only
 * server repair mutation on demand. The server mutation is idempotent and
 * never forces a premature reset — it reconstructs a missed closed cycle +
 * auto payment, opens the current cycle, and/or walks overdue transitions.
 *
 * S-A state-management §3.5: the server-first repair call below is the
 * deliberate sole server-first exception in finance, not a local-first
 * violation to "fix" by routing through SQLite + enqueueWrite. The repair is
 * owner-only server computation that must run exactly once against live
 * server state (missed-cycle reconstruction + overdue walks cannot be
 * emulated locally without changing sync semantics), so the hook keeps the
 * local read path on SQLite and pulls the server-created rows down right
 * after the mutation.
 */
export function useBillingCycleRepair() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['finance_recurring'])
  const [accountIdsWithOpenCycle, setAccountIdsWithOpenCycle] = useState<Set<string>>(new Set())
  const [isLoading, setIsLoading] = useState(true)
  const [repairing, setRepairing] = useState<Record<string, boolean>>({})
  const repairBillingCycle = useConvexMutation(api.finance.cycleRepair.repairBillingCycle)

  const reload = useCallback(async () => {
    if (!userId) {
      setAccountIdsWithOpenCycle(new Set())
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    try {
      const open = await billingCycleRepository.listOpen(userId)
      setAccountIdsWithOpenCycle(new Set(open.map((c) => c.creditAccountId)))
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => {
    void reload()
  }, [reload, writeCount])

  const needsRepair = useCallback(
    (accountId: string) => !accountIdsWithOpenCycle.has(accountId),
    [accountIdsWithOpenCycle],
  )

  const repair = useCallback(
    async (accountId: string) => {
      setRepairing((s) => ({ ...s, [accountId]: true }))
      try {
        const result = await repairBillingCycle({
          accountId: accountId as Id<'finance_accounts'>,
        })
        // Pull the server-created cycle/payment rows down, then refresh the
        // local open-cycle set so the repair button disappears when caught up.
        await getSyncEngine()?.sync()
        await reload()
        return result
      } finally {
        setRepairing((s) => ({ ...s, [accountId]: false }))
      }
    },
    [repairBillingCycle, reload],
  )

  return { needsRepair, repair, repairing, isLoading, reload }
}
