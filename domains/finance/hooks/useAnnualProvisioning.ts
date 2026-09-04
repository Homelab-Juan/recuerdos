import { useCallback, useEffect, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { emergencyFundRepository, recurringRepository, wealthRepository } from '@/lib/repositories'
import { useSwipeableTab } from '@/shared/ui/components'
import { obligationCycle, irregularYearPlan, quotaForTarget, sumMonthlyQuotas, type YearPlan, type ObligationCycle, type ObligationState } from '@/lib/finance/annualProvisioning'
import { replayReserved } from '@/lib/finance/reserveLedger'
import type { ProvisioningObligation } from '@/lib/repositories/finance/recurringRepository'
import type { EmergencyFund, EmergencyFundAllocation } from '@/lib/types/finance'
import type { WealthAllocationLine } from '@/lib/types/wealth'

export type AnnualProvisioning = {
  heroQuota: number
  averageQuota: number
  obligations: Array<ProvisioningObligation & ObligationState & { cycle: ObligationCycle }>
  yearPlan: YearPlan
  targetQuota?: number
  ledgerLines: WealthAllocationLine[]
}

/**
 * ADR-05 wiring: the per-obligation `reserved(o)` is replayed from the
 * provisioning reserve's ledger (top-up allocation rows, pro-rata
 * `reserve_withdrawal` lines, specific `provisioning_drawdown` lines) and fed
 * into A1's pace math — `quotaForObligation` / `sumMonthlyQuotas` /
 * `quotaForTarget` / `obligationCycle` consume the replayed values, never a
 * hardcoded zero. With no active provisioning reserve there is no funding and
 * every `reserved(o)` is 0 (through the replay, not a shortcut).
 */
export function buildAnnualProvisioning(input: {
  groups: ProvisioningObligation[]
  fund: EmergencyFund | null
  allocations: EmergencyFundAllocation[]
  lines: WealthAllocationLine[]
  today: Date
  year: number
}): AnnualProvisioning {
  const { groups, fund, allocations, lines, today, year } = input
  const replay = fund
    ? replayReserved(
        fund,
        allocations,
        lines,
        groups.map((group) => ({ recurring: group.parent, children: group.children })),
        today,
      )
    : null
  const baseStates = groups.map((group) => ({
    ...group,
    obligation: { recurring: group.parent, children: group.children },
    reserved: replay ? (replay.reserved[String(group.parent.id)] ?? 0) : 0,
    today,
    ledgerLines: lines,
  }))
  const obligations = baseStates.map((state) => ({
    ...state,
    cycle: obligationCycle(state.obligation, state, today),
  }))
  const yearPlan = irregularYearPlan(groups.flatMap(({ children }) => children), year, today)
  const allObligations = baseStates.map((state) => state.obligation)
  return {
    heroQuota: sumMonthlyQuotas(allObligations, baseStates, today),
    averageQuota: yearPlan.total / 12,
    targetQuota: quotaForTarget(yearPlan.total, allObligations, baseStates, today),
    obligations,
    yearPlan,
    ledgerLines: lines,
  }
}

export function useAnnualProvisioning(yearArg?: number) {
  const year = yearArg ?? new Date().getFullYear()
  const userId = useCurrentUserId()
  // The reserve ledger tables are part of this hook's write scopes: a top-up
  // (finance_emergency_fund_allocations), a drawdown or a plan-book change
  // (finance_emergency_funds / finance_wealth_allocations lines) must re-run
  // the replay on the next render, not only the wealth snapshot.
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring', 'share_grants', 'finance_emergency_funds', 'finance_emergency_fund_allocations', 'finance_wealth_allocations'])
  const [data, setData] = useState<AnnualProvisioning>()
  const load = useCallback(async () => {
    if (!userId) { setData(undefined); return }
    const today = new Date()
    const [groups, fund] = await Promise.all([
      recurringRepository.listProvisioningObligations(userId),
      emergencyFundRepository.getActiveByKind(userId, 'provisioning'),
    ])
    const [allocations, lines] = fund
      ? await Promise.all([
          emergencyFundRepository.listAllocations(userId, fund.id),
          wealthRepository.listReserveLedgerLines(userId, [fund.id]),
        ])
      : ([[], []] as [EmergencyFundAllocation[], WealthAllocationLine[]])
    setData(buildAnnualProvisioning({ groups, fund: fund ?? null, allocations, lines, today, year }))
  }, [userId, year])
  useEffect(() => { void load() }, [load, refreshKey, writeCount])
  return { data, year, isLoading: data === undefined, reload: load }
}
