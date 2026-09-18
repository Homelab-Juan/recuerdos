import { useSwipeableTab } from '@/shared/ui/components';
import { useMemo } from 'react';

import { toWorkoutSeries, type WorkoutSeries } from '@/domains/workouts/series';
import { useWorkoutList } from './useWorkoutList';

/**
 * Local-first timeseries query for the workouts screen: the shared
 * `fitness_workouts` snapshot (via `useWorkoutList`) projected through
 * `toWorkoutSeries` into per-workout HR/active-energy curves. With an
 * `exerciseId` the result narrows to that single workout (mobile
 * one-exercise selector); without it all series are returned (desktop
 * multi-series).
 */
export function useExerciseProgress(limit = 100, exerciseId?: string) {
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_workouts']);
  const snapshot = useWorkoutList(limit, `${refreshKey}:${writeCount}`);
  const allSeries = useMemo<WorkoutSeries[]>(() => (snapshot.data ?? []).map(toWorkoutSeries), [snapshot.data]);
  const series = useMemo(
    () => (exerciseId ? allSeries.filter((entry) => entry.id === exerciseId) : allSeries),
    [allSeries, exerciseId],
  );
  return {
    series,
    isLoading: snapshot.isLoading,
    isRefreshing: snapshot.isRefreshing,
    error: snapshot.error,
  };
}
