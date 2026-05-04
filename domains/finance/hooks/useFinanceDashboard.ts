import { useMemo } from 'react';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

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
  const breakdown = useCachedQuery(api["finance/dashboard"].getCategoryBreakdown, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });
  const plannedVsActual = useCachedQuery(api["finance/dashboard"].getPlannedVsActual, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });
  const plans = useCachedQuery(api["finance/plans"].listPlanEntries, {
    ...scopeQueryParams,
  });

  const isLoading = dashboard === undefined || breakdown === undefined || plannedVsActual === undefined || plans === undefined;

  if (__DEV__) {
    devFinanceLog('dashboard_query', {
      monthKey: resolvedMonthKey,
      hasDashboard: dashboard !== undefined,
      hasBreakdown: breakdown !== undefined,
      hasPlans: plans !== undefined,
    });
  }

  return {
    isLoading,
    monthKey: resolvedMonthKey,
    dashboard,
    breakdown,
    plannedVsActual,
    plans,
  };
}
