import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository';
import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';
import { useCallback, useEffect, useMemo, useRef } from 'react';

export function useDashboardData<T>(
  method: 'getFullDashboard' | 'getDashboardAsOf',
  key: string,
  skip?: boolean,
  refreshKey?: number,
): { data: T | undefined; hasData: boolean; isLoading: boolean; isRefreshing: boolean; error?: unknown } {
  const userId = useCurrentUserId();
  const warmJob = useMemo(() => userId ? createDashboardPrewarmJob<T>(userId, method, key) : undefined, [key, method, userId]);
  const runtimeKey = warmJob?.key ?? `finance.dashboard.${method}:anonymous:v1`;
  const load = useCallback(() => {
    if (!userId || skip) return Promise.resolve(undefined);
    return method === 'getFullDashboard'
      ? dashboardRepository.getFullDashboard(userId, key) as Promise<T>
      : dashboardRepository.getDashboardAsOf(userId, key) as Promise<T>;
  }, [userId, skip, method, key]);
  const runtimeOptions = useMemo(() => warmJob?.options ?? ({
    userId: userId ?? undefined,
    scopes: ['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'],
  }), [userId, warmJob]);
  const snapshot = useQueryRuntime<T | undefined>(runtimeKey, load, runtimeOptions);
  const previousRefreshKey = useRef(refreshKey);
  const previousSkip = useRef(skip);

  useEffect(() => {
    if (previousSkip.current && !skip) {
      void queryRuntime.fetch(runtimeKey, load, runtimeOptions).catch(() => undefined);
    }
    previousSkip.current = skip;
  }, [load, runtimeKey, runtimeOptions, skip]);

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey) {
      previousRefreshKey.current = refreshKey;
      queryRuntime.invalidate({ key: runtimeKey });
    }
  }, [refreshKey, runtimeKey]);

  if (skip) return { data: undefined, hasData: false, isLoading: false, isRefreshing: false, error: undefined };
  const data = snapshot?.data;
  return {
    data,
    hasData: data !== undefined,
    isLoading: data === undefined && (snapshot === undefined || snapshot.isRefreshing),
    isRefreshing: snapshot?.isRefreshing ?? false,
    error: snapshot?.error,
  };
}

/** The exact dashboard query contract used by useDashboardData and route warming. */
export function createDashboardPrewarmJob<T>(
  userId: string,
  method: 'getFullDashboard' | 'getDashboardAsOf',
  key: string,
): QueryPrewarmJob<T> {
  const runtimeKey = `user:${userId}:finance.dashboard.${method === 'getFullDashboard' ? 'full' : 'as-of'}:${key}:v1`;
  return {
    key: runtimeKey,
    loader: () => method === 'getFullDashboard'
      ? dashboardRepository.getFullDashboard(userId, key) as Promise<T>
      : dashboardRepository.getDashboardAsOf(userId, key) as Promise<T>,
    options: {
      userId,
      scopes: ['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'],
    },
  };
}
