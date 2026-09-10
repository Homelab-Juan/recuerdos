import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { splitRepository } from '@/lib/repositories';
import type { SplitItem } from '@/lib/types/finance';
import { useSwipeableTab } from '@/shared/ui/components';

/**
 * Hook-owned split-children read for `ExpandableSplitRow` (S-A §3.3).
 *
 * The row component keeps expand/animation UI state locally; the
 * subscription (`useSwipeableTab`) and the `splitRepository` read live here
 * so split children share one `queryRuntime` cache key instead of each row
 * re-fetching imperatively. Loading only starts once the row expands
 * (`enabled`), and write-count/tab changes refresh the cached children.
 */
export function useSplitChildren(
  transactionId: string,
  enabled: boolean,
): {
  children: SplitItem[] | undefined;
  isLoading: boolean;
} {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_split_items']);
  const runtimeKey = userId
    ? `user:${userId}:finance.splits:v1:tx=${transactionId}`
    : `finance.splits:anonymous:v1:tx=${transactionId}`;

  const load = useCallback(() => {
    return splitRepository.listByTransaction(transactionId);
  }, [transactionId]);
  const runtimeOptions = useMemo(() => ({
    enabled,
    userId: userId ?? undefined,
    scopes: ['finance_split_items'],
  }), [enabled, userId]);
  const snapshot = useQueryRuntime<SplitItem[]>(runtimeKey, load, runtimeOptions);
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: runtimeKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [refreshKey, runtimeKey, writeCount]);

  const children = snapshot?.data;
  return {
    children,
    isLoading: enabled && (snapshot === undefined || (children === undefined && snapshot.isRefreshing)),
  };
}
