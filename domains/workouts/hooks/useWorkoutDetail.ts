import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import type { WorkoutDetail } from '@/lib/types/fitness';
import { useSwipeableTab } from '@/shared/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';

export function useWorkoutDetail(workoutId: string) {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_workouts', 'fitness_workout_logs', 'fitness_exercise_notes']);
  const [workout, setWorkout] = useState<WorkoutDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    if (!userId || !workoutId) {
      setWorkout(null);
      return;
    }
    setIsLoading(true);
    try {
      const data = await workoutRepository.getById(userId, workoutId);
      if (currentRequest === requestId.current) setWorkout(data);
    } catch (e) {
      console.error('[useWorkoutDetail] load failed', e);
      // Keep the last successful snapshot visible during a failed refresh.
    } finally {
      if (currentRequest === requestId.current) setIsLoading(false);
    }
  }, [userId, workoutId]);

  useEffect(() => { load(); }, [load, refreshKey, writeCount]);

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

  return { workout, isLoading, saveUserMetadata, removeWorkout };
}
