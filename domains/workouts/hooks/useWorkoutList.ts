import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import type { Workout } from '@/lib/types/fitness';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import { useCallback } from 'react';

/** Shared local workout-list snapshot used by activity surfaces and cards. */
export function useWorkoutList(limit: number, refreshKey: unknown) {
  const userId = useCurrentUserId();
  const query = useCallback(
    () => userId
      ? workoutRepository.listWorkouts(userId, { userId, limit })
      : Promise.resolve<Workout[]>([]),
    [userId, limit],
  );
  return useStaleWhileRevalidate(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'fitness.workouts.list',
    resourceKey: `limit=${limit}`,
    refreshKey,
  });
}
