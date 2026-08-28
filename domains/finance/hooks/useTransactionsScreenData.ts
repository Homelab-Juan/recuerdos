import { useEffect, useState } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { recurringRepository, transactionRepository } from '@/lib/repositories';
import type { UpcomingRecurringEntry } from '@/lib/repositories/finance/recurringRepository';
import { useSwipeableTab } from '@/shared/ui/components';
import { measurePerformance } from '@/lib/performance/diagnostics';

export function useTransactionsScreenData() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_transactions', 'finance_recurring', 'share_grants']);
  const [hasTransactions, setHasTransactions] = useState<boolean | undefined>(undefined);
  const [upcomingRecurring, setUpcomingRecurring] = useState<UpcomingRecurringEntry[] | undefined>(undefined);

  useEffect(() => {
    if (!userId) {
      setHasTransactions(undefined);
      setUpcomingRecurring(undefined);
      return;
    }
    let cancelled = false;
    measurePerformance('finance.transactions-screen-data', () => Promise.all([
      transactionRepository.list(userId, {}, 1),
      recurringRepository.listUpcoming(userId),
    ]), { reads: 2 })
      .then(([firstTx, upcoming]) => {
        if (cancelled) return;
        setHasTransactions(firstTx.length > 0);
        setUpcomingRecurring(upcoming);
      })
      .catch((e) => {
        if (cancelled) return;
        console.error('[useTransactionsScreenData] load failed', e);
        setHasTransactions(false);
        setUpcomingRecurring([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey, writeCount]);

  return { hasTransactions, upcomingRecurring };
}
