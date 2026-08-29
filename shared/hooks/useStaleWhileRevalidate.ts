import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';

const queryIds = new WeakMap<() => Promise<unknown>, number>();
let nextQueryId = 1;

function getQueryIdentity(query: () => Promise<unknown>): string {
  const existing = queryIds.get(query);
  if (existing) return `query-${existing}`;
  const identity = nextQueryId++;
  queryIds.set(query, identity);
  return `query-${identity}`;
}

export type StaleWhileRevalidateOptions<T> = {
  enabled?: boolean;
  refreshKey?: unknown;
  /** A change here starts a new resource and resets the previous snapshot. */
  resourceKey?: unknown;
  initialData?: T;
  onError?: (error: unknown) => void;
  /** Optional stable namespace for sharing this query across hook instances. */
  queryKey?: string;
  /** User scope for runtime isolation when the query is identity-dependent. */
  userId?: string;
};

export type StaleWhileRevalidateResult<T> = {
  data: T | undefined;
  isLoading: boolean;
  isRefreshing: boolean;
  error: unknown;
  refetch: () => Promise<void>;
  updateData: (updater: T | ((current: T | undefined) => T)) => void;
};

/** Loads local data without blanking a previously loaded snapshot on refresh. */
export function useStaleWhileRevalidate<T>(
  query: () => Promise<T>,
  options: StaleWhileRevalidateOptions<T> = {},
): StaleWhileRevalidateResult<T> {
  const { enabled = true, refreshKey, resourceKey, initialData, onError, queryKey, userId } = options;
  const queryRef = useRef(query);
  const errorHandlerRef = useRef(onError);
  const [queryIdentity] = useState(() => queryKey ?? getQueryIdentity(query));
  const resourceIdentity = useMemo(() => {
    if (resourceKey === undefined) return 'default';
    try { return JSON.stringify(resourceKey); } catch { return String(resourceKey); }
  }, [resourceKey]);
  // The compatibility wrapper is used by identity-dependent queries across
  // domains. Keep the user boundary in the key itself, not only in entry
  // metadata, so a user switch cannot synchronously expose the prior user's
  // snapshot before the new local read completes.
  const userIdentity = userId ? `user:${userId}` : 'anonymous';
  const runtimeKey = `swr:${userIdentity}:${queryIdentity}:${resourceIdentity}`;
  const runtimeOptions = useMemo(() => ({ enabled, userId }), [enabled, userId]);
  // Pass the render's query for key changes (for example when a day gains an
  // assignment); the runtime intentionally does not treat closure identity as
  // a cache-key change.
  const snapshot = useQueryRuntime(runtimeKey, query, runtimeOptions);
  const lastErrorRef = useRef<unknown>(undefined);
  const previousRefreshKeyRef = useRef(refreshKey);

  useEffect(() => { queryRef.current = query; errorHandlerRef.current = onError; }, [query, onError]);

  const refetch = useCallback(async () => {
    if (!enabled) return;
    try {
      await queryRuntime.fetch(runtimeKey, () => queryRef.current(), runtimeOptions);
    } catch (caught: unknown) {
      errorHandlerRef.current?.(caught);
    }
  }, [enabled, runtimeKey, runtimeOptions]);

  const updateData = useCallback((updater: T | ((current: T | undefined) => T)) => {
    const current = queryRuntime.getSnapshot<T>(runtimeKey)?.data;
    const next = typeof updater === 'function'
      ? (updater as (value: T | undefined) => T)(current)
      : updater;
    queryRuntime.setData(runtimeKey, next, runtimeOptions);
  }, [runtimeKey, runtimeOptions]);

  useEffect(() => {
    if (initialData !== undefined && queryRuntime.getSnapshot<T>(runtimeKey) === undefined) {
      queryRuntime.setData(runtimeKey, initialData, runtimeOptions);
    }
    const refreshChanged = !Object.is(previousRefreshKeyRef.current, refreshKey);
    previousRefreshKeyRef.current = refreshKey;
    if (enabled && refreshChanged) void refetch();
  }, [enabled, refreshKey, runtimeKey, initialData, refetch, runtimeOptions]);

  useEffect(() => {
    if (!enabled) {
      lastErrorRef.current = undefined;
      return;
    }
    const error = snapshot?.error;
    if (error !== undefined && error !== lastErrorRef.current) {
      lastErrorRef.current = error;
      errorHandlerRef.current?.(error);
    }
  }, [enabled, snapshot?.error]);

  return {
    data: enabled ? snapshot?.data : undefined,
    isLoading: enabled && snapshot?.data === undefined,
    isRefreshing: enabled && snapshot?.data !== undefined && snapshot.isRefreshing,
    error: enabled ? snapshot?.error : undefined,
    refetch,
    updateData,
  };
}
