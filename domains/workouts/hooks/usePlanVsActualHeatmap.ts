import { useCurrentUserId } from '@/lib/auth';
import { routineRepository, workoutRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import { useCallback } from 'react';

import {
  buildPlanVsActualHeatmap,
  type PlanVsActualHeatmap,
} from '@/domains/workouts/planVsActual';

const EMPTY: PlanVsActualHeatmap = {
  hasData: false,
  startMonthKey: null,
  endMonthKey: null,
  months: [],
  plannedDays: 0,
  actualDays: 0,
  bothDays: 0,
  actualByDay: [],
};

// Full-range bounds for the two bounded per-user reads below.
const MIN_DAY_KEY = '0000-01-01';
const MAX_DAY_KEY = '9999-12-31';

/**
 * Local-first read of the two independent training streams for the
 * plan-vs-actual heatmap: planned `fitness_calendar_assignments` and actual
 * `fitness_workout_logs` per-day volume. Reads go screen -> hook ->
 * routineRepository.list / workoutRepository.getAssignmentsForRange /
 * workoutRepository.getVolumeForRange -> SQLite. Nothing waits on auth,
 * network, or sync.
 */
export function usePlanVsActualHeatmap() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount([
    'fitness_calendar_assignments',
    'fitness_workout_logs',
    'fitness_routines',
  ]);
  const query = useCallback(async (): Promise<PlanVsActualHeatmap> => {
    if (!userId) return EMPTY;
    const [routines, assignments, volumes] = await Promise.all([
      routineRepository.list(userId),
      workoutRepository.getAssignmentsForRange(userId, MIN_DAY_KEY, MAX_DAY_KEY),
      workoutRepository.getVolumeForRange(userId, MIN_DAY_KEY, MAX_DAY_KEY),
    ]);
    return buildPlanVsActualHeatmap(routines, assignments, volumes);
  }, [userId]);

  return useStaleWhileRevalidate<PlanVsActualHeatmap>(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'fitness.plan_vs_actual_heatmap',
    refreshKey: writeCount,
  });
}
