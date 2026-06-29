import { useMemo } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import { devFinanceLog } from '../devLog';
import { useFinanceScope } from './useFinanceScope';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function useFinanceDashboard(monthKey?: string) {
  const { getScopeQueryParams } = useFinanceScope();
  const resolvedMonthKey = useMemo(() => monthKey ?? toMonthKey(new Date()), [monthKey]);
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const dashboard = useCachedQuery(api["finance/dashboard"].getFinanceDashboard, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });

  const isLoading = dashboard === undefined;

  if (__DEV__) {
    devFinanceLog('dashboard_query', {
      monthKey: resolvedMonthKey,
      hasDashboard: dashboard !== undefined,
    });
  }

  return {
    isLoading,
    monthKey: resolvedMonthKey,
    dashboard,
  };
}
