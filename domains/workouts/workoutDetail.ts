import type { Workout, WorkoutDetail } from '@/lib/types/fitness';

export function workoutToDetail(workout: Workout): WorkoutDetail {
  const healthKit = (workout.healthKitData ?? {}) as Record<string, unknown>;
  const userMeta = (workout.userMeta ?? {}) as Record<string, unknown>;

  return {
    id: workout.id,
    userId: workout.userId,
    externalId: workout.externalId,
    dayKey: workout.dayKey,
    startedAt: workout.startedAt,
    endedAt: workout.endedAt,
    durationSeconds: workout.durationSeconds,
    name: workout.name,
    activeEnergyKJ: typeof healthKit.activeEnergyBurnedKJ === 'number' ? healthKit.activeEnergyBurnedKJ : undefined,
    avgHeartRate: typeof healthKit.avgHeartRate === 'number' ? healthKit.avgHeartRate : undefined,
    maxHeartRate: typeof healthKit.maxHeartRate === 'number' ? healthKit.maxHeartRate : undefined,
    minHeartRate: typeof healthKit.minHeartRate === 'number' ? healthKit.minHeartRate : undefined,
    userMetaUrl: typeof userMeta.url === 'string' ? userMeta.url : undefined,
    userMetaLugar: typeof userMeta.lugar === 'string' ? userMeta.lugar : undefined,
  };
}
