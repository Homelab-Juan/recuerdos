import { useState, useEffect, useCallback, useRef } from 'react';

import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';
import { createBoundedMemoryCache } from '../utils/memoryCache';

const dashboardCache = createBoundedMemoryCache<unknown>(24);

export function useDashboardData<T>(
  method: 'getFullDashboard' | 'getDashboardAsOf',
  key: string,
  skip?: boolean,
  refreshKey?: number,
): { data: T | undefined; hasData: boolean; isLoading: boolean; isRefreshing: boolean; error?: unknown } {
  const userId = useCurrentUserId();
  const [data, setData] = useState<T | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<unknown>();
  const [dataIdentity, setDataIdentity] = useState<string | undefined>();
  const requestId = useRef(0);
  const hasData = useRef(false);
  const cacheKey = userId ? `${userId}:${method}:${key}` : undefined;

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setDataIdentity(cacheKey);
    const cached = cacheKey ? dashboardCache.get(cacheKey) as T | undefined : undefined;
    if (cached !== undefined) {
      setData(cached);
      hasData.current = true;
    }
    if (!userId || skip) {
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    setIsLoading(!hasData.current);
    setIsRefreshing(hasData.current);
    setError(undefined);
    try {
      if (method === 'getFullDashboard') {
        const result = await dashboardRepository.getFullDashboard(userId, key);
        if (currentRequest === requestId.current) {
           setData(result as unknown as T);
           dashboardCache.set(cacheKey!, result);
          hasData.current = true;
        }
      } else {
        const result = await dashboardRepository.getDashboardAsOf(userId, key);
        if (currentRequest === requestId.current) {
           setData(result as unknown as T);
           dashboardCache.set(cacheKey!, result);
          hasData.current = true;
        }
      }
    } catch (e) {
      console.error(`[useDashboardData] ${method} failed`, e);
      if (currentRequest === requestId.current) setError(e);
    } finally {
      if (currentRequest === requestId.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [userId, method, key, skip, cacheKey]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const visibleData = dataIdentity === cacheKey ? data : undefined;
  return { data: visibleData, hasData: visibleData !== undefined, isLoading: visibleData === undefined || isLoading, isRefreshing, error };
}
