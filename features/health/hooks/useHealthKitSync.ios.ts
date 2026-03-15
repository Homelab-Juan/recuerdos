import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';
import Constants from 'expo-constants';
import React from 'react';
import { Platform } from 'react-native';

const STEPS_ID = 'HKQuantityTypeIdentifierStepCount' as const;
const WEIGHT_ID = 'HKQuantityTypeIdentifierBodyMass' as const;

const READ_TYPES = [STEPS_ID, WEIGHT_ID] as const;

type HealthKitSyncState = {
  canConnectHealth: boolean;
  connectingHealth: boolean;
  healthConnectionStatus?: 'unavailable' | 'connected' | 'failed';
  lastHealthSyncAt?: number;
  requestHealthConnect: () => Promise<void>;
};

function isRunningInExpoGo(): boolean {
  return (
    Constants.executionEnvironment === 'storeClient' ||
    Constants.appOwnership === 'expo'
  );
}

export function useHealthKitSync(): HealthKitSyncState {
  const syncSnapshot = useConvexMutation(api.health.upsertHealthKitSnapshot);
  const [connectingHealth, setConnectingHealth] = React.useState(false);
  const [healthConnectionStatus, setHealthConnectionStatus] = React.useState<'unavailable' | 'connected' | 'failed' | undefined>();
  const [lastHealthSyncAt, setLastHealthSyncAt] = React.useState<number | undefined>();

  const canConnectHealth = Platform.OS === 'ios' && !isRunningInExpoGo();
  const healthkitRef = React.useRef<any>(null);
  const removeStepsSubscriptionRef = React.useRef<(() => void) | undefined>(undefined);
  const removeWeightSubscriptionRef = React.useRef<(() => void) | undefined>(undefined);

  const syncNow = React.useCallback(async (healthkit: any) => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const [stepsStats, latestWeight] = await Promise.all([
      healthkit.queryStatisticsForQuantity(STEPS_ID, ['cumulativeSum'], {
        filter: { date: { startDate: startOfToday, endDate: endOfToday } },
        unit: 'count',
      }),
      healthkit.getMostRecentQuantitySample(WEIGHT_ID, 'kg'),
    ]);

    if (stepsStats?.sumQuantity?.quantity != null) {
      await syncSnapshot({
        dayKey: toDayKey(now),
        steps: Math.round(stepsStats.sumQuantity.quantity),
      });
    }

    if (latestWeight?.quantity != null && latestWeight?.startDate) {
      await syncSnapshot({
        dayKey: toDayKey(new Date(latestWeight.startDate)),
        weightKg: latestWeight.quantity,
      });
    }
  }, [syncSnapshot]);

  const cleanupSubscriptions = React.useCallback(() => {
    removeStepsSubscriptionRef.current?.();
    removeWeightSubscriptionRef.current?.();
    removeStepsSubscriptionRef.current = undefined;
    removeWeightSubscriptionRef.current = undefined;
  }, []);

  const requestHealthConnect = React.useCallback(async () => {
    if (!canConnectHealth) {
      setHealthConnectionStatus('unavailable');
      return;
    }

    setConnectingHealth(true);
    try {
      const healthkit = healthkitRef.current ?? require('@kingstinct/react-native-healthkit');
      healthkitRef.current = healthkit;

      await healthkit.requestAuthorization({ toRead: READ_TYPES });
      await healthkit.enableBackgroundDelivery(STEPS_ID, healthkit.UpdateFrequency.hourly);
      await healthkit.enableBackgroundDelivery(WEIGHT_ID, healthkit.UpdateFrequency.immediate);

      await syncNow(healthkit);

      cleanupSubscriptions();
      const stepsSub = healthkit.subscribeToChanges(STEPS_ID, () => {
        void syncNow(healthkit);
      });
      const weightSub = healthkit.subscribeToChanges(WEIGHT_ID, () => {
        void syncNow(healthkit);
      });
      removeStepsSubscriptionRef.current = typeof stepsSub?.remove === 'function' ? stepsSub.remove : undefined;
      removeWeightSubscriptionRef.current = typeof weightSub?.remove === 'function' ? weightSub.remove : undefined;

      setLastHealthSyncAt(Date.now());
      setHealthConnectionStatus('connected');
    } catch {
      setHealthConnectionStatus('failed');
    } finally {
      setConnectingHealth(false);
    }
  }, [canConnectHealth, cleanupSubscriptions, syncNow]);

  React.useEffect(() => {
    if (!canConnectHealth) return;

    return () => {
      cleanupSubscriptions();
    };
  }, [canConnectHealth, cleanupSubscriptions]);

  return {
    canConnectHealth,
    connectingHealth,
    healthConnectionStatus,
    lastHealthSyncAt,
    requestHealthConnect,
  };
}
