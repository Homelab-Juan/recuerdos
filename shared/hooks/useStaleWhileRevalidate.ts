import { useCallback, useEffect, useRef, useState } from 'react';

export type StaleWhileRevalidateOptions<T> = {
  enabled?: boolean;
  refreshKey?: unknown;
  /** A change here starts a new resource and resets the previous snapshot. */
  resourceKey?: unknown;
  initialData?: T;
  onError?: (error: unknown) => void;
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
  const { enabled = true, refreshKey, resourceKey, initialData, onError } = options;
  const queryRef = useRef(query);
  const errorHandlerRef = useRef(onError);
  const resourceRef = useRef(resourceKey);
  const [data, setData] = useState<T | undefined>(initialData);
  const [loaded, setLoaded] = useState(Boolean(initialData !== undefined));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const requestRef = useRef(0);
  const enabledRef = useRef(enabled);
  const loadedRef = useRef(initialData !== undefined);

  useEffect(() => { queryRef.current = query; errorHandlerRef.current = onError; }, [query, onError]);

  const refetch = useCallback(async () => {
    if (!enabled) return;
    const request = ++requestRef.current;
    setIsRefreshing(loadedRef.current);
    setError(undefined);
    try {
      const next = await queryRef.current();
      if (request !== requestRef.current) return;
      setData(next);
       loadedRef.current = true;
       setLoaded(true);
    } catch (caught: unknown) {
      if (request !== requestRef.current) return;
      setError(caught);
      errorHandlerRef.current?.(caught);
    } finally {
      if (request === requestRef.current) setIsRefreshing(false);
    }
  }, [enabled]);

  const updateData = useCallback((updater: T | ((current: T | undefined) => T)) => {
    setData((current) => typeof updater === 'function'
      ? (updater as (value: T | undefined) => T)(current)
      : updater);
    loadedRef.current = true;
    setLoaded(true);
  }, []);

  useEffect(() => {
    const resourceChanged = !Object.is(resourceRef.current, resourceKey);
    if (resourceChanged) {
      resourceRef.current = resourceKey;
      requestRef.current += 1;
      setData(initialData);
      loadedRef.current = false;
      setLoaded(false);
      setError(undefined);
    }
    if (enabledRef.current && !enabled) {
      requestRef.current += 1;
      setIsRefreshing(false);
    }
    if (!enabledRef.current && enabled) {
      loadedRef.current = false;
      setLoaded(false);
    }
    enabledRef.current = enabled;
    if (!enabled) {
      return;
    }
    // The effect is the subscription boundary for the async repository query.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refetch();
  }, [enabled, refreshKey, resourceKey, refetch]);

  return {
    data,
    isLoading: enabled && !loaded,
    isRefreshing: enabled && isRefreshing,
    error,
    refetch,
    updateData,
  };
}
