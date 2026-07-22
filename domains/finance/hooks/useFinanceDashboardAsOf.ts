import { useSwipeableTab } from '@/shared/ui/components';
import type { FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';

import { useDashboardData } from './useDashboardData';

export function useFinanceDashboardAsOf(dayKey: string) {
  const { refreshKey, writeCount } = useSwipeableTab();

  const { data: dashboard, isLoading } = useDashboardData<FinanceDashboard>(
    'getDashboardAsOf',
    dayKey,
    false,
    refreshKey + writeCount,
  );

  return {
    isLoading,
    dayKey,
    dashboard,
  };
}
