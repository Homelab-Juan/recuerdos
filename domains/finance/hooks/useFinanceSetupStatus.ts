import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

export function useFinanceSetupStatus() {
  const accounts = useCachedQuery(api['finance/accounts'].listAccounts, {
    scope: 'all',
  });

  const accountCount = accounts?.length ?? 0;

  return {
    isLoading: accounts === undefined,
    hasAccounts: accountCount > 0,
    accountCount,
    accounts: accounts ?? [],
  };
}
