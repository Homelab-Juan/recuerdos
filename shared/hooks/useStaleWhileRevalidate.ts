import { useCallback, useEffect, useMemo, useRef } from 'react';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';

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
  const queryIdentityRef = useRef(queryKey ?? `anonymous-${Math.random().toString(36).slice(2)}`);
  const resourceIdentity = useMemo(() => {
    if (resourceKey === undefined) return 'default';
    try { return JSON.stringify(resourceKey); } catch { return String(resourceKey); }
  }, [resourceKey]);
  const runtimeKey = `swr:${queryIdentityRef.current}:${resourceIdentity}`;
  const runtimeOptions = useMemo(() => ({ userId }), [userId]);
  const snapshot = useQueryRuntime(runtimeKey, () => queryRef.current(), runtimeOptions);
  const initializedKeyRef = useRef(runtimeKey);
  const lastErrorRef = useRef<unknown>(undefined);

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
    if (initializedKeyRef.current !== runtimeKey) initializedKeyRef.current = runtimeKey;
    if (initialData !== undefined && queryRuntime.getSnapshot<T>(runtimeKey) === undefined) {
      queryRuntime.setData(runtimeKey, initialData, runtimeOptions);
    }
    if (!enabled) {
      return;
    }
    // The effect is the subscription boundary for the async repository query.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refetch();
  }, [enabled, refreshKey, runtimeKey, initialData, refetch, runtimeOptions]);

  useEffect(() => {
    const error = snapshot?.error;
    if (error !== undefined && error !== lastErrorRef.current) {
      lastErrorRef.current = error;
      errorHandlerRef.current?.(error);
    }
  }, [snapshot?.error]);

  return {
    data: snapshot?.data,
    isLoading: enabled && snapshot?.data === undefined && snapshot?.isRefreshing === true,
    isRefreshing: enabled && snapshot?.data !== undefined && snapshot.isRefreshing,
    error: snapshot?.error,
    refetch,
    updateData,
  };
}
