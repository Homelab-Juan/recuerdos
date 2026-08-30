import { useCallback, useEffect, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { recurringRepository } from '@/lib/repositories'
import { useSwipeableTab } from '@/shared/ui/components'
import type { RecurringFrequency } from './useRecurringForm'

export type EligibleGoalRecurring = {
  recurringId: string
  name: string
  amount: number
  frequency: RecurringFrequency
  interval?: number
  nextDayKey: string
}

function isMoreThanMonthly(frequency: string, interval?: number): boolean {
  if (frequency === 'manual') return true
  if (frequency === 'yearly') return true
  if (frequency === 'intervalMonths' && (interval ?? 1) > 1) return true
  if (frequency === 'intervalYears' && (interval ?? 1) > 1) return true
  return false
}

export function useSavingsGoalRecurrings() {
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring', 'finance_transactions', 'share_grants'])
  const [recurrings, setRecurrings] = useState<EligibleGoalRecurring[]>([])
  const [isLoading, setIsLoading] = useState(false)

  const load = useCallback(async () => {
    if (!userId) { setRecurrings([]); return }
    setIsLoading(true)
    try {
      const [upcoming, manual] = await Promise.all([
        recurringRepository.listUpcoming(userId),
        recurringRepository.listManual(userId),
      ])
      const byId = new Map<string, EligibleGoalRecurring>()
      for (const entry of upcoming) {
        if (entry.kind !== 'expense') continue
        if (!isMoreThanMonthly(entry.frequency, entry.interval)) continue
        const existing = byId.get(entry.recurringId)
        if (existing && existing.nextDayKey <= entry.nextDayKey) continue
        byId.set(entry.recurringId, {
          recurringId: entry.recurringId,
          name: entry.name,
          amount: entry.amount,
          frequency: entry.frequency as RecurringFrequency,
          interval: entry.interval,
          nextDayKey: entry.nextDayKey,
        })
      }
      for (const entry of manual) {
        if (entry.kind !== 'expense') continue
        if (!byId.has(entry.recurringId)) {
          byId.set(entry.recurringId, {
            recurringId: entry.recurringId,
            name: entry.name,
            amount: entry.amount,
            frequency: 'manual',
            nextDayKey: '',
          })
        }
      }
      setRecurrings([...byId.values()].sort((a, b) => a.name.localeCompare(b.name)))
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { void load() }, [load, refreshKey, writeCount])

  return { recurrings, isLoading, reload: load }
}
