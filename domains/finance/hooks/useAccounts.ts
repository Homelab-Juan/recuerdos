import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { useMemo } from 'react';

import { useFinanceScope } from './useFinanceScope';

export function useAccounts() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const accounts = useCachedQuery(api["finance/accounts"].listAccounts, scopeQueryParams);
  const isLoading = accounts === undefined;
  return { accounts, isLoading };
}
