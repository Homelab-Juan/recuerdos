import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export function useAccounts() {
  const { getScopeQueryParams } = useFinanceScope();
  return useCachedQuery(api.finance.listAccounts, getScopeQueryParams());
}
