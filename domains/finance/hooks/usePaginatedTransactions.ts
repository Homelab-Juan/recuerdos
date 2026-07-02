import { useQuery } from 'convex/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import type { FinanceTransaction } from '../types/finance.types';
import { useFinanceScope } from './useFinanceScope';

const PAGE_SIZE = 10;
const GROUP_SCOPE_ARGS = { scope: 'all' as const };

type CursorState = {
  cursorForNextPage: string | null;
  balanceBeforeMap: Record<string, number> | undefined;
  isDone: boolean;
};

export function usePaginatedTransactions() {
  const { getScopeQueryParams, isAll, scope: rawScope } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const scopeKey = useMemo(() => JSON.stringify(scopeQueryParams), [scopeQueryParams]);

  // ── State ───────────────────────────────────────────────────────────────
  const [fetchedRows, setFetchedRows] = useState<FinanceTransaction[]>([]);
  const [activeCursor, setActiveCursor] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<'loading-first' | 'loading-more' | 'idle'>('loading-first');

  // Refs to avoid stale closures in callbacks and to carry cursor state
  // across renders without resetting when data arrives.
  const isDoneRef = useRef(false);
  const cursorStateRef = useRef<CursorState>({
    cursorForNextPage: null,
    balanceBeforeMap: undefined,
    isDone: false,
  });
  const pendingLoadRef = useRef(false);
  const loadMoreGuardRef = useRef(false);
  const lastScopeKeyRef = useRef(scopeKey);
  const hasLoadedOnceRef = useRef(false);

  // ── Reset when scope changes ────────────────────────────────────────────
  useEffect(() => {
    if (scopeKey !== lastScopeKeyRef.current) {
      lastScopeKeyRef.current = scopeKey;
      setFetchedRows([]);
      setActiveCursor(null);
      setLoadStatus('loading-first');
      isDoneRef.current = false;
      cursorStateRef.current = { cursorForNextPage: null, balanceBeforeMap: undefined, isDone: false };
      pendingLoadRef.current = false;
      loadMoreGuardRef.current = false;
      hasLoadedOnceRef.current = false;
    }
  }, [scopeKey]);

  // ── Query (control via activeCursor — changes only when loading more) ──
  const queryArgs = useMemo(() => {
    if (rawScope === 'shared') return 'skip';
    return {
      scope: scopeQueryParams.scope as 'personal' | 'group' | 'all' | 'shared',
      groupId: scopeQueryParams.groupId,
      limit: PAGE_SIZE,
      cursor: activeCursor ?? undefined,
      balanceBeforeMap: cursorStateRef.current.balanceBeforeMap,
    };
    // activeCursor is the only dynamic trigger; scopeKey resets everything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeQueryParams, activeCursor, rawScope]);

  const pageData = useQuery(api['finance/transactions'].listTransactionsPage, queryArgs);

  // ── Process page data (new page or reactive update) ─────────────────────
  useEffect(() => {
    if (!pageData || rawScope === 'shared') return;

    const newPage = pendingLoadRef.current as boolean;
    pendingLoadRef.current = false;

    if (newPage) {
      // Append deduplicated rows.
      setFetchedRows(prev => {
        const seen = new Set(prev.map(tx => tx.id));
        const deduped = pageData.page.filter(tx => !seen.has(tx.id));
        if (deduped.length === 0) return prev;
        return [...prev, ...deduped];
      });
    } else {
      // Reactive update — replace the last ~PAGE_SIZE rows in-place.
      setFetchedRows(prev => {
        if (prev.length === 0) return pageData.page as FinanceTransaction[];
        const lastN = Math.min(PAGE_SIZE, prev.length);
        return [...prev.slice(0, prev.length - lastN), ...(pageData.page as FinanceTransaction[])];
      });
    }

    cursorStateRef.current = {
      cursorForNextPage: pageData.nextCursor,
      balanceBeforeMap: pageData.balanceAfterMap,
      isDone: pageData.isDone,
    };
    isDoneRef.current = pageData.isDone;
    hasLoadedOnceRef.current = true;
    loadMoreGuardRef.current = false;
    setLoadStatus('idle');
  }, [pageData, rawScope]);

  // ── Shared and group transactions (unchanged logic) ─────────────────────
  const groupTx = useCachedQuery(
    isAll ? api['finance/transactions'].listGroupTransactions : 'skip',
    isAll ? GROUP_SCOPE_ARGS : 'skip',
  );

  const sharedTx = useCachedQuery(
    api['finance/transactions'].listSharedTransactions,
    scopeQueryParams,
  );

  // ── Merge owned + group + shared, dedupe, sort ──────────────────────────
  const transactions = useMemo<FinanceTransaction[]>(() => {
    if (rawScope === 'shared') {
      return (sharedTx ?? []) as FinanceTransaction[];
    }

    let merged: FinanceTransaction[] = [];
    if (fetchedRows.length > 0) {
      merged = [...fetchedRows];
    }
    if (isAll && groupTx) {
      merged = [...merged, ...(groupTx as FinanceTransaction[])];
    }
    if (sharedTx) {
      merged = [...merged, ...(sharedTx as FinanceTransaction[])];
    }

    const seen = new Set<string>();
    return merged
      .filter((tx) => {
        if (seen.has(tx.id)) return false;
        seen.add(tx.id);
        return true;
      })
      .sort((a, b) => {
        const byTime = b.occurredAt - a.occurredAt;
        if (byTime !== 0) return byTime;
        const ta = a.transactionTime ?? '';
        const tb = b.transactionTime ?? '';
        return tb.localeCompare(ta);
      });
  }, [fetchedRows, groupTx, sharedTx, isAll, rawScope]);

  // ── Derived loading states ──────────────────────────────────────────────
  const isLoadingFirst = loadStatus === 'loading-first' && !hasLoadedOnceRef.current;
  const isLoadingMore = loadStatus === 'loading-more';
  const hasMore = rawScope === 'shared' ? false : !isDoneRef.current;

  // ── loadMore ────────────────────────────────────────────────────────────
  const loadMore = useCallback(() => {
    if (isDoneRef.current || loadMoreGuardRef.current) return;
    const next = cursorStateRef.current.cursorForNextPage;
    if (!next) return; // first page hasn't resolved yet
    loadMoreGuardRef.current = true;
    pendingLoadRef.current = true;
    setActiveCursor(next);
    setLoadStatus('loading-more');
  }, []);

  return {
    transactions,
    loadMore,
    isLoadingFirst,
    isLoadingMore,
    hasMore,
  };
}
