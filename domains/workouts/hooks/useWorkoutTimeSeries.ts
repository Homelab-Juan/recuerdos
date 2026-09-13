import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import { useCallback } from 'react';

import { toWorkoutSeries, type WorkoutSeries } from '@/domains/workouts/series';

/**
 * Local-first read of the imported Apple Watch workouts, projected to the
 * per-workout HR/active-energy curves the web time-series view renders.
 * Reads go screen -> hook -> workoutRepository.listWorkouts -> SQLite.
 */
export function useWorkoutTimeSeries(limit = 100) {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount('fitness_workouts');
  const query = useCallback(
    () => userId
      ? workoutRepository
          .listWorkouts(userId, { userId, limit })
          .then((rows) => rows.map(toWorkoutSeries))
      : Promise.resolve<WorkoutSeries[]>([]),
    [userId, limit],
  );
  return useStaleWhileRevalidate<WorkoutSeries[]>(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'fitness.workouts.timeseries',
    resourceKey: `limit=${limit}`,
    refreshKey: writeCount,
  });
}
