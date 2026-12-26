import { Alert, Text } from '@mantine/core';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../auth/client';
import type { PrincipalScope } from '../auth/scoped';
import {
  initTraining,
  persistTrainingLastRefreshed,
  readTrainingLastRefreshed,
  type TrainingRuntime,
} from './store';

interface TrainingDataValue {
  runtime: TrainingRuntime;
  persisted: boolean;
  refreshing: boolean;
  lastRefreshed: string | null;
  refreshError: string | null;
  refresh: () => Promise<void>;
}

const TrainingDataContext = createContext<TrainingDataValue | null>(null);

export function useTrainingData(): TrainingDataValue {
  const value = useContext(TrainingDataContext);
  if (!value) throw new Error('useTrainingData must be used inside TrainingDataProvider');
  return value;
}

export function TrainingDataProvider({
  scope,
  onSessionExpired,
  children,
}: {
  scope: PrincipalScope | null;
  onSessionExpired: (reason: string) => void;
  children: ReactNode;
}) {
  const [runtime, setRuntime] = useState<TrainingRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const onSessionExpiredRef = useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;

  const scopeUser = scope?.userId;
  const scopeHousehold = scope?.householdId;
  useEffect(() => {
    if (!scopeUser || !scopeHousehold) return;
    let cancelled = false;
    let created: TrainingRuntime | null = null;
    setInitError(null);
    void initTraining({ userId: scopeUser, householdId: scopeHousehold })
      .then((r) => {
        created = r;
        if (cancelled) {
          void r.dispose();
          return;
        }
        setRuntime(r);
        setLastRefreshed(readTrainingLastRefreshed({ userId: scopeUser, householdId: scopeHousehold }));
        void r.preload().then(async () => {
          if (!cancelled && await r.refresh()) {
            const refreshedAt = new Date().toISOString();
            persistTrainingLastRefreshed({ userId: scopeUser, householdId: scopeHousehold }, refreshedAt);
            if (!cancelled) setLastRefreshed(refreshedAt);
          }
        }).catch((e: unknown) => {
          if (cancelled) return;
          if (e instanceof ApiError && e.status === 401 && e.code === 'unauthenticated') {
            onSessionExpiredRef.current('Your session has expired or was revoked. Please log in again.');
          } else if (!cancelled) {
            setRefreshError(e instanceof Error ? e.message : 'Training history could not be loaded.');
          }
        });
      })
      .catch(() => {
        if (!cancelled) setInitError('Training storage could not be initialized. Your server data is unchanged.');
      });
    return () => {
      cancelled = true;
      if (created) void created.dispose();
      setRuntime(null);
      setLastRefreshed(null);
      setRefreshError(null);
    };
  }, [scopeUser, scopeHousehold]);

  const refresh = useCallback(async () => {
    if (!runtime) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      if (await runtime.refresh() && scopeUser && scopeHousehold) {
        const refreshedAt = new Date().toISOString();
        persistTrainingLastRefreshed({ userId: scopeUser, householdId: scopeHousehold }, refreshedAt);
        setLastRefreshed(refreshedAt);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && e.code === 'unauthenticated') {
        onSessionExpiredRef.current('Your session has expired or was revoked. Please log in again.');
      } else {
        setRefreshError(e instanceof Error ? e.message : 'Training data could not be refreshed.');
      }
    } finally {
      setRefreshing(false);
    }
  }, [runtime, scopeUser, scopeHousehold]);

  useEffect(() => {
    if (!runtime) return;
    const refetch = () => { if (document.visibilityState === 'visible' && navigator.onLine) void refresh(); };
    window.addEventListener('online', refetch);
    document.addEventListener('visibilitychange', refetch);
    return () => {
      window.removeEventListener('online', refetch);
      document.removeEventListener('visibilitychange', refetch);
    };
  }, [runtime, refresh]);

  if (initError) return <Alert color="red">{initError}</Alert>;
  if (!runtime) return <Text c="dimmed">Opening your private training history…</Text>;
  return (
    <TrainingDataContext.Provider value={{
      runtime,
      persisted: runtime.persisted,
      refreshing,
      lastRefreshed,
      refreshError,
      refresh,
    }}>
      {children}
    </TrainingDataContext.Provider>
  );
}
