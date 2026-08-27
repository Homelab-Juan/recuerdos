import { useCallback, useEffect, useState } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { routineRepository } from '@/lib/repositories';
import { useSwipeableTab } from '@/shared/ui/components';
import type { ExerciseRef } from '@/lib/types/fitness';
import type { Exercise, Routine } from '@/domains/routines/types/routine.types';
import type { ExerciseId, RoutineId } from '@/lib/types/branded';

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

export function useRoutines() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_routines', 'fitness_exercises']);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [selectedId, setSelectedId] = useState<RoutineId | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Local counter to force re-read of exercises after mutations.  Keeps the
  // list in sync even if the global writeCount should already trigger it;
  // it is cheap insurance against any races in the write-counter plumbing.
  const [exerciseRefreshKey, setExerciseRefreshKey] = useState(0);

  const load = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const data = await routineRepository.list(userId);
      setRoutines(data);
    } catch (e) {
      console.error('[useRoutines] load failed', e);
      setRoutines([]);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  const refreshExercises = useCallback(() => {
    setExerciseRefreshKey((k) => k + 1);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey, writeCount]);

  useEffect(() => {
    if (!routines.length) return;
    if (selectedId === null && routines.length > 0) {
      setSelectedId(routines[0].id);
    } else if (selectedId !== null && !routines.find((r) => r.id === selectedId)) {
      setSelectedId(routines[0]?.id ?? null);
    }
  }, [routines, selectedId]);

  const selectedRoutine = routines.find((r) => r.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId) {
      setExercises([]);
      return;
    }
    let cancelled = false;
    routineRepository.listExercises(selectedId).then((refs) => {
      if (!cancelled) setExercises(refs.map((ref) => exerciseRefToDomain(ref, selectedId)));
    });
    return () => { cancelled = true; };
  }, [selectedId, refreshKey, writeCount, exerciseRefreshKey]);

  const handleCreate = useCallback(async (name: string) => {
    if (!userId) return;
    const result = await routineRepository.create({ userId, name });
    await load();
    if (result.data.id) {
      setSelectedId(result.data.id);
    }
  }, [userId, load]);

  const handleDelete = useCallback(() => {
    if (!selectedRoutine) return;
    routineRepository.delete(selectedRoutine.id).then(() => load());
  }, [selectedRoutine, load]);

  const handleAddExercise = useCallback(async (values: {
    name: string;
    sets: string;
    reps: string;
    trackSides: boolean;
    notes: string;
  }) => {
    if (!selectedId || !userId || !values.name.trim()) return;
    await routineRepository.addExercise(selectedId, {
      userId,
      name: values.name.trim(),
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      ...(values.trackSides ? { trackSides: true } : {}),
      ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
    });
    await load();
    refreshExercises();
  }, [selectedId, userId, load, refreshExercises]);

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
    await load();
    refreshExercises();
  }, [load, refreshExercises]);

  const handleDeleteExercise = useCallback((exercise: Exercise) => {
    routineRepository.deleteExercise(exercise.id).then(() => {
      load();
      refreshExercises();
    });
  }, [load, refreshExercises]);

  const handleReorder = useCallback((orderedKeys: string[]) => {
    routineRepository.reorderExercises(
      orderedKeys.map((id, index) => ({
        id: id as ExerciseId,
        order: index,
      })),
    ).then(() => {
      load();
      refreshExercises();
    });
  }, [load, refreshExercises]);

  const commitRename = useCallback((name: string) => {
    const trimmed = name.trim();
    if (selectedId && trimmed) {
      routineRepository.update(selectedId, { name: trimmed }).then(() => load());
    }
  }, [selectedId, load]);

  return {
    routines,
    selectedId,
    setSelectedId,
    selectedRoutine,
    exercises,
    handleCreate,
    handleDelete,
    handleAddExercise,
    handleSaveEdit,
    handleDeleteExercise,
    handleReorder,
    commitRename,
  };
}
