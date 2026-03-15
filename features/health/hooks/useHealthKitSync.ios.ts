import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';
import Constants from 'expo-constants';
import React from 'react';
import { Platform } from 'react-native';

const STEPS_ID = 'HKQuantityTypeIdentifierStepCount' as const;
const WEIGHT_ID = 'HKQuantityTypeIdentifierBodyMass' as const;

const READ_TYPES = [STEPS_ID, WEIGHT_ID] as const;

function isRunningInExpoGo(): boolean {
  return (
    Constants.executionEnvironment === 'storeClient' ||
    Constants.appOwnership === 'expo'
  );
}

export function useHealthKitSync() {
  const syncSnapshot = useConvexMutation(api.health.upsertHealthKitSnapshot);

  React.useEffect(() => {
    if (Platform.OS !== 'ios' || isRunningInExpoGo()) return;

    let cancelled = false;
    let removeStepsSubscription: (() => void) | undefined;
    let removeWeightSubscription: (() => void) | undefined;

    const syncNow = async (healthkit: any) => {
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

      if (cancelled) return;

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
    };

    const bootstrap = async () => {
      try {
        // Lazy require prevents Expo Go from evaluating NitroModules.
        const healthkit = require('@kingstinct/react-native-healthkit');

        await healthkit.requestAuthorization({ toRead: READ_TYPES });
        await healthkit.enableBackgroundDelivery(STEPS_ID, healthkit.UpdateFrequency.hourly);
        await healthkit.enableBackgroundDelivery(WEIGHT_ID, healthkit.UpdateFrequency.immediate);

        await syncNow(healthkit);

        const stepsSub = healthkit.subscribeToChanges(STEPS_ID, () => {
          void syncNow(healthkit);
        });
        const weightSub = healthkit.subscribeToChanges(WEIGHT_ID, () => {
          void syncNow(healthkit);
        });

        removeStepsSubscription = typeof stepsSub?.remove === 'function' ? stepsSub.remove : undefined;
        removeWeightSubscription = typeof weightSub?.remove === 'function' ? weightSub.remove : undefined;
      } catch {
        // Ignore runtime errors so health dashboard remains usable without HealthKit.
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
      removeStepsSubscription?.();
      removeWeightSubscription?.();
    };
  }, [syncSnapshot]);
}
