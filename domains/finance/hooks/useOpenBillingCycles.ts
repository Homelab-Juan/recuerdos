import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export type OpenBillingCycleRow = {
  id: string;
  creditAccountId: Id<'finance_accounts'>;
  accountName: string;
  currency: string;
  amount: number;
  cycleStartDayKey: string;
  cycleEndDayKey: string;
  timezone: string | undefined;
  closingTime: string | undefined;
};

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
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const cycles = useCachedQuery(api['finance/billingCyclesQueries'].listOpenBillingCycles, scopeQueryParams);

  return {
    cycles: (cycles ?? []) as OpenBillingCycleRow[],
    isLoading: cycles === undefined,
  };
}
