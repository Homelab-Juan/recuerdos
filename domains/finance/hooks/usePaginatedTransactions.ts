import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';

import type { TransactionRow } from '@/lib/types/finance';
import { useFinanceScope } from './useFinanceScope';

const PAGE_SIZE = 10;

export function usePaginatedTransactions() {
  const userId = useCurrentUserId();
  const { getScopeQueryParams } = useFinanceScope();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_transactions', 'finance_split_items', 'share_grants']);
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const scopeKey = useMemo(() => JSON.stringify(scopeQueryParams), [scopeQueryParams]);

  const [fetchedRows, setFetchedRows] = useState<TransactionRow[]>([]);
  const [loadStatus, setLoadStatus] = useState<'loading-first' | 'loading-more' | 'idle'>('loading-first');

  const offsetRef = useRef(0);
  const isDoneRef = useRef(false);
  const loadMoreGuardRef = useRef(false);
  const lastScopeKeyRef = useRef(scopeKey);
  const hasLoadedOnceRef = useRef(false);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (scopeKey !== lastScopeKeyRef.current) {
      lastScopeKeyRef.current = scopeKey;
      setFetchedRows([]);
      setLoadStatus('loading-first');
      offsetRef.current = 0;
      isDoneRef.current = false;
      loadMoreGuardRef.current = false;
      hasLoadedOnceRef.current = false;
    }
  }, [scopeKey]);

  const load = useCallback(async (isLoadMore: boolean) => {
    if (!userId) return;
    cancelledRef.current = false;
    setLoadStatus(isLoadMore ? 'loading-more' : 'loading-first');

    try {
      const offset = isLoadMore ? offsetRef.current : 0;
      const result = await transactionRepository.listPage(userId, {
        limit: PAGE_SIZE,
        offset,
      });

      if (cancelledRef.current) return;

      if (isLoadMore) {
        setFetchedRows(prev => {
          const seen = new Set(prev.map(tx => tx.id));
          const deduped = result.page.filter(tx => !seen.has(tx.id));
          if (deduped.length === 0) return prev;
          return [...prev, ...deduped];
        });
      } else {
        setFetchedRows(result.page as TransactionRow[]);
      }

      offsetRef.current = offset + result.page.length;
      isDoneRef.current = result.isDone;
      hasLoadedOnceRef.current = true;
    } catch (e) {
      console.error('[usePaginatedTransactions] load failed', e);
      if (!cancelledRef.current) {
        if (!isLoadMore) setFetchedRows([]);
      }
    } finally {
      if (!cancelledRef.current) {
        loadMoreGuardRef.current = false;
        setLoadStatus('idle');
      }
    }
  }, [userId]);

  useEffect(() => {
    load(false);
    return () => { cancelledRef.current = true; };
  }, [load, scopeKey, refreshKey, writeCount]);

  const transactions = useMemo<TransactionRow[]>(() => {
    const seen = new Set<string>();
    return fetchedRows
      .filter(tx => {
        if (seen.has(tx.id)) return false;
        seen.add(tx.id);
        return true;
      })
      .sort((a, b) => {
        const byDay = b.dayKey.localeCompare(a.dayKey);
        if (byDay !== 0) return byDay;
        const ta = a.transactionTime ?? '';
        const tb = b.transactionTime ?? '';
        return tb.localeCompare(ta);
      });
  }, [fetchedRows]);

  const isLoadingFirst = loadStatus === 'loading-first' && !hasLoadedOnceRef.current;
  const isLoadingMore = loadStatus === 'loading-more';
  const hasMore = !isDoneRef.current;

  const loadMore = useCallback(() => {
    if (isDoneRef.current || loadMoreGuardRef.current) return;
    loadMoreGuardRef.current = true;
    load(true);
  }, [load]);

  return {
    transactions,
    loadMore,
    isLoadingFirst,
    isLoadingMore,
    hasMore,
  };
}
