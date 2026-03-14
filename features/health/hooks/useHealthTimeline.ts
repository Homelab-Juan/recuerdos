import { api, useConvexQuery } from '@/lib/convex/queries';

export function useHealthTimeline(enabled: boolean, todayKey: string, limit = 140) {
  const weightHistory = useConvexQuery(
    api.health.listWeightHistory,
    enabled ? { limit } : 'skip',
  );
  const measurementHistory = useConvexQuery(
    api.health.listMeasurementHistory,
    enabled ? { limit } : 'skip',
  );
  const healthMeasurementHistory = useConvexQuery(
    api.health.listHealthMeasurements,
    enabled ? { limit } : 'skip',
  );
  const injectionCycles = useConvexQuery(
    api.health.listInjectionCycles,
    enabled ? { dayKey: todayKey, limit: 24 } : 'skip',
  );

  return {
    weightHistory,
    measurementHistory,
    healthMeasurementHistory,
    injectionCycles,
  };
}
