import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useMemo } from 'react';

import type { FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';

import { devFinanceLog } from '../devLog';
import { useDashboardData } from './useDashboardData';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function defaultMonthKey(): string {
  return toMonthKey(new Date());
}

export function useFinanceDashboard(monthKey?: string) {
  const resolvedMonthKey = useMemo(() => monthKey ?? toMonthKey(new Date()), [monthKey]);
  const writeCount = useWriteCount(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants']);

  const { data: dashboard, hasData, isLoading, isRefreshing, error } = useDashboardData<FinanceDashboard>(
    'getFullDashboard',
    resolvedMonthKey,
    false,
    writeCount,
  );

  if (__DEV__) {
    devFinanceLog('dashboard_query', {
      monthKey: resolvedMonthKey,
      hasDashboard: dashboard !== undefined,
    });
  }

  return {
    isLoading,
    hasData,
    isRefreshing,
    error,
    monthKey: resolvedMonthKey,
    dashboard,
  };
}
