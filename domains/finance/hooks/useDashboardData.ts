import { useState, useEffect, useCallback } from 'react';

import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';

export function useDashboardData<T>(
  method: 'getFullDashboard' | 'getDashboardAsOf',
  key: string,
  skip?: boolean,
  refreshKey?: number,
): { data: T | undefined; isLoading: boolean } {
  const userId = useCurrentUserId();
  const [data, setData] = useState<T | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    if (!userId || skip) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      if (method === 'getFullDashboard') {
        const result = await dashboardRepository.getFullDashboard(userId, key);
        setData(result as unknown as T);
      } else {
        const result = await dashboardRepository.getDashboardAsOf(userId, key);
        setData(result as unknown as T);
      }
    } catch (e) {
      console.error(`[useDashboardData] ${method} failed`, e);
      setData(undefined);
    } finally {
      setIsLoading(false);
    }
  }, [userId, method, key, skip]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return { data, isLoading };
}
