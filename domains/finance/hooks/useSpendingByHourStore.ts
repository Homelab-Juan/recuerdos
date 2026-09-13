import { useCurrentUserId } from '@/lib/auth';
import { storeRepository } from '@/lib/repositories/finance/storeRepository';
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import { useCallback } from 'react';

import {
  buildSpendingByHourStore,
  type SpendingByHourStore,
} from '@/domains/finance/spendingByHourStore';

const EMPTY: SpendingByHourStore = {
  total: 0,
  withTime: 0,
  withStore: 0,
  hours: [],
  stores: [],
  hasAny: false,
};

/**
 * Local-first read of the spending-by-hour / spending-by-store breakdown.
 * Reads go screen -> hook -> transactionRepository.list /
 * storeRepository.list -> SQLite. Nothing waits on auth, network, or sync, and
 * the view renders whatever the local rows say — sparse "not enough data"
 * states included — without reaching for Convex.
 */
export function useSpendingByHourStore() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_transactions', 'finance_stores', 'share_grants']);
  const query = useCallback(async (): Promise<SpendingByHourStore> => {
    if (!userId) return EMPTY;
    const [transactions, stores] = await Promise.all([
      transactionRepository.list(userId, {}, 100000),
      storeRepository.list(userId),
    ]);
    return buildSpendingByHourStore(transactions, stores);
  }, [userId]);

  return useStaleWhileRevalidate<SpendingByHourStore>(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'finance.spending_by_hour_store',
    refreshKey: writeCount,
  });
}
