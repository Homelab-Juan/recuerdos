import { useMemo } from 'react';

import { useOpenBillingCycles } from './useOpenBillingCycles';
import { useBillingCycleRepair } from './useBillingCycleRepair';
import { useFinanceDashboard } from './useFinanceDashboard';

/**
 * The accounts-surface view hook (plan §2.2, finance slice 02-A).
 *
 * Folds the former `useFinanceAccountsData` + `useAccounts` alias +
 * `useOpenBillingCycles` consumer into one hook:
 *   - visible accounts (balances, hierarchy via `parentAccountId`, credit
 *     terms) from the shared month-keyed `useFinanceDashboard` read, so the
 *     accounts surface and the dashboard never double-read the composite;
 *   - open credit-card billing cycles (the live per-cycle running totals,
 *     consumer moved here from `OverviewScreen`);
 *   - billing-cycle repair state (needsRepair / repair / repairing).
 *
 * The write scope is the dashboard composite's scope; repository mutations
 * (create/update/delete) bump `finance_accounts` and invalidate the shared
 * entry once.
 */
export function useAccountsView() {
  const dashboard = useFinanceDashboard();
  const { cycles: openCycles, isResolved: areCyclesResolved } = useOpenBillingCycles();
  const { needsRepair, repair, repairing, reload } = useBillingCycleRepair();

  const accounts = dashboard.accounts?.accounts ?? [];

  const totals = useMemo(() => {
    let totalLiquid = 0;
    let totalCredit = 0;
    for (const acc of accounts) {
      if (acc.type === 'credit') {
        totalCredit += Math.abs(acc.balance ?? 0);
      } else {
        totalLiquid += acc.balance ?? 0;
      }
    }
    return { totalLiquid, totalCredit };
  }, [accounts]);

  const creditCycleAccrued = openCycles.reduce((sum, c) => sum + c.amount, 0);

  return {
    accounts,
    totals,
    openCycles,
    areCyclesResolved,
    creditCycleAccrued,
    needsRepair,
    repair,
    repairing,
    reload,
    netWorth: dashboard.netWorth,
    checkingBalance: dashboard.checkingBalance,
    savingsBalance: dashboard.savingsBalance,
    investmentBalance: dashboard.investmentBalance,
    currency: dashboard.accounts?.currency,
    isLoading: dashboard.isLoading,
    isRefreshing: dashboard.isRefreshing,
    hasData: dashboard.hasData,
    error: dashboard.error,
  };
}
