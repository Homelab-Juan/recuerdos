import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export function useMonthlySummary(monthKey: string) {
  const { getScopeQueryParams } = useFinanceScope();
  return useCachedQuery(api["finance/dashboard"].getMonthlySummary, {
    monthKey,
    ...getScopeQueryParams(),
  });
}
