import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export function useStores() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const stores = useCachedQuery(api['finance/stores'].listStores, scopeQueryParams);

  return {
    stores: stores ?? [],
    isLoading: stores === undefined,
  };
}
