import { useCallback, useMemo, useState } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { routineRepository } from '@/lib/repositories';
import { useSwipeableTab } from '@/shared/ui/components';
import type { ExerciseRef } from '@/lib/types/fitness';
import type { Exercise, Routine } from '@/domains/routines/types/routine.types';
import type { ExerciseId, RoutineId } from '@/lib/types/branded';
import { useStaleWhileRevalidate } from '@/shared/hooks';

function exerciseRefToDomain(ref: ExerciseRef, routineId: RoutineId): Exercise {
  return {
    id: ref.exerciseId,
    name: ref.name,
    sets: ref.sets,
    reps: ref.reps,
    order: ref.order,
    routineId,
    trackSides: ref.trackSides,
    notes: ref.notes,
  };
}

export function useRoutineLibrary() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_routines', 'fitness_exercises']);
  const [selectedId, setSelectedId] = useState<RoutineId | null>(null);
  const load = useCallback(() => userId ? routineRepository.list(userId) : Promise.resolve([]), [userId]);
  const result = useStaleWhileRevalidate(load, { userId: userId ?? undefined, queryKey: 'fitness.routines.list', resourceKey: 'all', refreshKey: `${refreshKey}:${writeCount}` });
  const routines = useMemo<Routine[]>(() => result.data ?? [], [result.data]);
  const effectiveSelectedId = selectedId !== null && routines.some((routine) => routine.id === selectedId)
    ? selectedId
    : routines[0]?.id ?? null;
  const exercisesQuery = useCallback(
    () => effectiveSelectedId
      ? routineRepository.listExercises(effectiveSelectedId).then((refs) => refs.map((ref) => exerciseRefToDomain(ref, effectiveSelectedId)))
      : Promise.resolve<Exercise[]>([]),
    [effectiveSelectedId],
  );
  const selectedRoutine = routines.find((r) => r.id === effectiveSelectedId) ?? null;
  const exercisesResult = useStaleWhileRevalidate(exercisesQuery, {
    enabled: Boolean(effectiveSelectedId),
    userId: userId ?? undefined,
    queryKey: 'fitness.routine.exercises',
    resourceKey: effectiveSelectedId ?? 'none',
    refreshKey: `${refreshKey}:${writeCount}`,
  });
  const exercises = exercisesResult.data ?? [];

  const handleCreate = useCallback(async (name: string) => {
    if (!userId) return;
    const result = await routineRepository.create({ userId, name });
    if (result.data.id) {
      setSelectedId(result.data.id);
    }
  }, [userId]);

  const handleDelete = useCallback(() => {
    if (!selectedRoutine) return;
    void routineRepository.delete(selectedRoutine.id);
  }, [selectedRoutine]);

  const handleAddExercise = useCallback(async (values: {
    name: string;
    sets: string;
    reps: string;
    trackSides: boolean;
    notes: string;
  }) => {
    if (!effectiveSelectedId || !userId || !values.name.trim()) return;
    await routineRepository.addExercise(effectiveSelectedId, {
      userId,
      name: values.name.trim(),
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      ...(values.trackSides ? { trackSides: true } : {}),
      ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
    });
  }, [effectiveSelectedId, userId]);

  const handleSaveEdit = useCallback(async (
    exerciseId: ExerciseId,
    values: { name: string; sets: string; reps: string; trackSides: boolean; notes: string },
  ) => {
    await routineRepository.updateExercise(exerciseId, {
      name: values.name,
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      trackSides: values.trackSides,
      notes: values.notes.trim(),
    });
  }, []);

  const handleDeleteExercise = useCallback((exercise: Exercise) => {
    void routineRepository.deleteExercise(exercise.id);
  }, []);

  const handleReorder = useCallback((orderedKeys: string[]) => {
    routineRepository.reorderExercises(
      orderedKeys.map((id, index) => ({
        id: id as ExerciseId,
        order: index,
      })),
    );
  }, []);

  const commitRename = useCallback((name: string) => {
    const trimmed = name.trim();
    if (effectiveSelectedId && trimmed) {
      void routineRepository.update(effectiveSelectedId, { name: trimmed });
    }
  }, [effectiveSelectedId]);

  return {
    routines,
    selectedId: effectiveSelectedId,
    setSelectedId,
    selectedRoutine,
    exercises,
    isLoading: result.isLoading || exercisesResult.isLoading,
    isRefreshing: result.isRefreshing || exercisesResult.isRefreshing,
    error: result.error ?? exercisesResult.error,
    refetch: result.refetch,
    handleCreate,
    handleDelete,
    handleAddExercise,
    handleSaveEdit,
    handleDeleteExercise,
    handleReorder,
    commitRename,
  };
}
