import { useCurrentUserId } from '@/lib/auth';
import { recurringRepository, transactionRepository } from '@/lib/repositories';
import type { UpcomingRecurringEntry } from '@/lib/repositories/finance/recurringRepository';
import { useSwipeableTab } from '@/shared/ui/components';
import { measurePerformance } from '@/lib/performance/diagnostics';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { useEffect, useRef } from 'react';

export function useTransactionsScreenData() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_transactions', 'finance_recurring', 'share_grants']);
  const key = userId ? `user:${userId}:finance.transactions-screen-data:v1` : 'finance.transactions-screen-data:anonymous';
  const previousRefreshKey = useRef(refreshKey);
  const snapshot = useQueryRuntime<{ hasTransactions: boolean; upcomingRecurring: UpcomingRecurringEntry[] }>(key, () => {
    if (!userId) return Promise.resolve({ hasTransactions: undefined as never, upcomingRecurring: undefined as never });
    return measurePerformance('finance.transactions-screen-data', () => Promise.all([
      transactionRepository.list(userId, {}, 1),
      recurringRepository.listUpcoming(userId),
    ]), { reads: 2 })
      .then(([firstTx, upcoming]) => ({ hasTransactions: firstTx.length > 0, upcomingRecurring: upcoming }));
  }, { userId: userId ?? undefined, scopes: ['finance_transactions', 'finance_recurring', 'share_grants'], staleTimeMs: 1000 });

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey) {
      previousRefreshKey.current = refreshKey;
      queryRuntime.invalidate({ key });
    }
  }, [key, refreshKey]);

  void writeCount;
  return {
    hasTransactions: userId ? (snapshot?.error ? false : snapshot?.data?.hasTransactions) : undefined,
    upcomingRecurring: userId ? (snapshot?.error ? [] : snapshot?.data?.upcomingRecurring) : undefined,
  };
}
