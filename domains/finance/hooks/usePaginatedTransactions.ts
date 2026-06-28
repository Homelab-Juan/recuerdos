import { usePaginatedQuery } from 'convex/react';
import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import type { FinanceTransaction } from '../types/finance.types';
import { useFinanceScope } from './useFinanceScope';

const PAGE_SIZE = 10;
const GROUP_SCOPE_ARGS = { scope: 'all' as const };

export function usePaginatedTransactions() {
  const { getScopeQueryParams, isAll, scope: rawScope } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const paginatedArgs = useMemo(() => {
    const args: { scope: typeof scopeQueryParams.scope; groupId?: typeof scopeQueryParams.groupId } = {
      scope: scopeQueryParams.scope,
    };
    if (scopeQueryParams.groupId) {
      args.groupId = scopeQueryParams.groupId;
    }
    return args;
  }, [scopeQueryParams]);

  const {
    results: ownedResults,
    status,
    isLoading,
    loadMore: rawLoadMore,
  } = usePaginatedQuery(
    api['finance/transactions'].paginatedListTransactions,
    paginatedArgs,
    { initialNumItems: PAGE_SIZE },
  );

  // Reactive subscription that picks up newly inserted items the
  // paginated query may miss (cursor-based pagination with order("desc")
  // doesn't include items inserted after the cursor).
  const allTx = useCachedQuery(
    api['finance/transactions'].listTransactions,
    paginatedArgs,
  );

  const groupTx = useCachedQuery(
    isAll ? api['finance/transactions'].listGroupTransactions : 'skip',
    isAll ? GROUP_SCOPE_ARGS : 'skip',
  );

  const sharedTx = useCachedQuery(
    api['finance/transactions'].listSharedTransactions,
    scopeQueryParams,
  );

  const transactions = useMemo<FinanceTransaction[]>(() => {
    if (rawScope === 'shared') {
      return ((sharedTx ?? []) as FinanceTransaction[]);
    }

    let merged: FinanceTransaction[] = [];

    // allTx is the reactive source; ownedResults supplements when
    // the non-paginated query hits its cap (300).
    if (allTx) {
      merged = [...(allTx as FinanceTransaction[])];
    }
    if (ownedResults) {
      merged = [...merged, ...(ownedResults as FinanceTransaction[])];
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
        // within same day, sort by transactionTime descending
        const ta = a.transactionTime ?? '';
        const tb = b.transactionTime ?? '';
        return tb.localeCompare(ta);
      });
  }, [allTx, ownedResults, groupTx, sharedTx, isAll, rawScope]);

  const hasMore = rawScope === 'shared' ? false : status !== 'Exhausted';
  const isLoadingFirst = isLoading;
  const isLoadingMore = status === 'LoadingMore';
  // Treat as loading if we haven't received the reactive source yet
  const isLoadingFirstWithFallback = isLoadingFirst && allTx === undefined;

  const loadMore = () => {
    if (hasMore && status === 'CanLoadMore') {
      rawLoadMore(PAGE_SIZE);
    }
  };

  return {
    transactions,
    loadMore,
    isLoadingFirst: isLoadingFirstWithFallback,
    isLoadingMore,
    hasMore,
  };
}
