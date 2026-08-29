import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import type { WorkoutDetail } from '@/lib/types/fitness';
import { useSwipeableTab } from '@/shared/ui/components';
import { useCallback } from 'react';
import { useStaleWhileRevalidate } from '@/shared/hooks';

export function useWorkoutDetail(workoutId: string) {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_workouts', 'fitness_workout_logs', 'fitness_exercise_notes']);
  const load = useCallback(() => userId && workoutId
    ? workoutRepository.getById(userId, workoutId)
    : Promise.resolve(null), [userId, workoutId]);
  const result = useStaleWhileRevalidate<WorkoutDetail | null>(load, {
    userId: userId ?? undefined,
    queryKey: 'fitness.workout.detail',
    resourceKey: workoutId,
    refreshKey: `${refreshKey}:${writeCount}`,
  });

  const saveUserMetadata = useCallback(async (data: { url?: string; lugar?: string }) => {
    if (!userId || !workoutId) return null;
    const result = await workoutRepository.updateUserMetadata(userId, workoutId, data);
    return result;
  }, [userId, workoutId]);

  const removeWorkout = useCallback(async () => {
    if (!userId || !workoutId) return null;
    const result = await workoutRepository.deleteWorkout(userId, workoutId);
    return result;
  }, [userId, workoutId]);

  return { workout: result.data ?? null, isLoading: result.isLoading, isRefreshing: result.isRefreshing, error: result.error, refetch: result.refetch, saveUserMetadata, removeWorkout };
}
