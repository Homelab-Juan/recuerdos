import { useState, useEffect, useCallback, useRef } from 'react';

import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';

export function useDashboardData<T>(
  method: 'getFullDashboard' | 'getDashboardAsOf',
  key: string,
  skip?: boolean,
  refreshKey?: number,
): { data: T | undefined; isLoading: boolean; isRefreshing: boolean; error?: unknown } {
  const userId = useCurrentUserId();
  const [data, setData] = useState<T | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<unknown>();
  const requestId = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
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
          hasData.current = true;
        }
      } else {
        const result = await dashboardRepository.getDashboardAsOf(userId, key);
        if (currentRequest === requestId.current) {
          setData(result as unknown as T);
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
  }, [userId, method, key, skip]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return { data, isLoading, isRefreshing, error };
}
