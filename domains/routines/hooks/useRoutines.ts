import { useCallback, useEffect, useRef, useState } from 'react';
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
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    if (!userId) return;
    setIsLoading(true);
    try {
      const data = await routineRepository.list(userId);
      if (currentRequest === requestId.current) setRoutines(data);
    } catch (e) {
      console.error('[useRoutines] load failed', e);
      // Keep the last successful snapshot visible during a failed refresh.
    } finally {
      if (currentRequest === requestId.current) setIsLoading(false);
    }
  }, [userId]);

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
  }, [selectedId, refreshKey, writeCount]);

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
    if (!selectedId || !userId || !values.name.trim()) return;
    await routineRepository.addExercise(selectedId, {
      userId,
      name: values.name.trim(),
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      ...(values.trackSides ? { trackSides: true } : {}),
      ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
    });
  }, [selectedId, userId]);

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
    if (selectedId && trimmed) {
      void routineRepository.update(selectedId, { name: trimmed });
    }
  }, [selectedId]);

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
