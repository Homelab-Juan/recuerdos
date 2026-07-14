import { useSwipeableTab } from '@/shared/ui/components';
import type { FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';

import { useDashboardData } from './useDashboardData';

export function useFinanceDashboardAsOf(dayKey: string) {
  const { refreshKey } = useSwipeableTab();

  const { data: dashboard, isLoading } = useDashboardData<FinanceDashboard>(
    'getDashboardAsOf',
    dayKey,
    false,
    refreshKey,
  );

  return {
    isLoading,
    dayKey,
    dashboard,
  };
}
