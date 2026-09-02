import { useCallback, useEffect, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { recurringRepository } from '@/lib/repositories'
import { useSwipeableTab } from '@/shared/ui/components'
import { obligationCycle, irregularYearPlan, quotaForTarget, sumMonthlyQuotas, type YearPlan, type ObligationCycle, type ObligationState } from '@/lib/finance/annualProvisioning'
import type { ProvisioningObligation } from '@/lib/repositories/finance/recurringRepository'

export type AnnualProvisioning = {
  heroQuota: number
  averageQuota: number
  obligations: Array<ProvisioningObligation & ObligationState & { cycle: ObligationCycle }>
  yearPlan: YearPlan
  targetQuota?: number
}

export function useAnnualProvisioning(yearArg?: number) {
  const year = yearArg ?? new Date().getFullYear()
  const userId = useCurrentUserId()
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring', 'share_grants'])
  const [data, setData] = useState<AnnualProvisioning>()
  const load = useCallback(async () => {
    if (!userId) { setData(undefined); return }
    const groups = await recurringRepository.listProvisioningObligations(userId)
    const today = new Date()
    const baseStates = groups.map((group) => ({
      ...group,
      obligation: { recurring: group.parent, children: group.children },
      today,
    }))
    const obligations = baseStates.map((state) => ({
      ...state,
      cycle: obligationCycle(state.obligation, state, today),
    }))
    const yearPlan = irregularYearPlan(groups.flatMap(({ children }) => children), year, today)
    const allObligations = baseStates.map((state) => state.obligation)
    setData({
      heroQuota: sumMonthlyQuotas(allObligations, baseStates, today),
      averageQuota: yearPlan.total / 12,
      targetQuota: quotaForTarget(yearPlan.total, allObligations, baseStates, today),
      obligations,
      yearPlan,
    })
  }, [userId, year])
  useEffect(() => { void load() }, [load, refreshKey, writeCount])
  return { data, year, isLoading: data === undefined, reload: load }
}
