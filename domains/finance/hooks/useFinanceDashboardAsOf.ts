import { useSwipeableTab } from '@/shared/ui/components';
import type { FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';

import { useDashboardData } from './useDashboardData';

export function useFinanceDashboardAsOf(dayKey: string) {
  const { refreshKey, writeCount } = useSwipeableTab(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants']);

  const { data: dashboard, hasData, isLoading, isRefreshing } = useDashboardData<FinanceDashboard>(
    'getDashboardAsOf',
    dayKey,
    false,
    refreshKey + writeCount,
  );

  return {
    isLoading,
    isRefreshing,
    hasData,
    dayKey,
    dashboard,
  };
}
