import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

export function useHealthTimeline(
  enabled: boolean,
  todayKey: string,
  limit = 140,
  includeInjectionCycles = true,
) {
  const weightHistory = useCachedQuery(
    api["health/weight"].listWeightHistory,
    enabled ? { limit } : 'skip',
  );
  const measurementHistory = useCachedQuery(
    api["health/measurements"].listMeasurementHistory,
    enabled ? { limit } : 'skip',
  );
  const healthMeasurementHistory = useCachedQuery(
    api["health/measurements"].listHealthMeasurements,
    enabled ? { limit } : 'skip',
  );
  const injectionCycles = useCachedQuery(
    api["health/medication"].listInjectionCycles,
    enabled && includeInjectionCycles ? { dayKey: todayKey, limit: 24 } : 'skip',
  );

  return {
    weightHistory,
    measurementHistory,
    healthMeasurementHistory,
    injectionCycles,
  };
}
