import { useMemo } from 'react';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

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

  const dashboard = useCachedQuery(api.finance.getFinanceDashboard, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });
  const breakdown = useCachedQuery(api.finance.getCategoryBreakdown, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });
  const plannedVsActual = useCachedQuery(api.finance.getPlannedVsActual, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  });
  const plans = useCachedQuery(api.finance.listPlanEntries, {
    ...scopeQueryParams,
  });

  return {
    monthKey: resolvedMonthKey,
    dashboard,
    breakdown,
    plannedVsActual,
    plans,
  };
}
