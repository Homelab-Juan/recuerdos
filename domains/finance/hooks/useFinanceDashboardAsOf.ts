import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export function useFinanceDashboardAsOf(dayKey: string) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const dashboard = useCachedQuery(api["finance/dashboard"].getFinanceDashboardAsOf, {
    dayKey,
    ...scopeQueryParams,
  });

  const isLoading = dashboard === undefined;

  return {
    isLoading,
    dayKey,
    dashboard,
  };
}
