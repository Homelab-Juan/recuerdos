import { useCallback, useEffect, useState } from 'react';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import type { Exercise, Routine } from '@/domains/routines/types/routine.types';

export function useRoutines() {
  const [selectedId, setSelectedId] = useState<Id<'fitness_routines'> | null>(null);

  const routinesData = useCachedQuery(api.workout.routines.listAll);
  const routines: Routine[] = routinesData ?? [];

  useEffect(() => {
    if (!routinesData) return;
    if (selectedId === null && routinesData.length > 0) {
      setSelectedId(routinesData[0]._id);
    } else if (selectedId !== null && !routinesData.find((r) => r._id === selectedId)) {
      setSelectedId(routinesData[0]?._id ?? null);
    }
  }, [routinesData, selectedId]);

  const selectedRoutine = routines.find((r) => r._id === selectedId) ?? null;

  const exercises = useCachedQuery(
    api.workout.routines.getExercises,
    selectedId ? { routineId: selectedId } : 'skip',
  ) as Exercise[] | undefined;

  const createRoutine = useConvexMutation(api.workout.routines.createRoutine);
  const renameRoutine = useConvexMutation(api.workout.routines.renameRoutine);
  const deleteRoutine = useConvexMutation(api.workout.routines.deleteRoutine);
  const addExercise = useConvexMutation(api.workout.routines.addExercise);
  const updateExercise = useConvexMutation(api.workout.routines.updateExercise);
  const deleteExercise = useConvexMutation(api.workout.routines.deleteExercise);
  const reorderExercises = useConvexMutation(api.workout.routines.reorderExercises);

  const handleCreate = async (name: string) => {
    const id = (await createRoutine({ name })) as Id<'fitness_routines'> | undefined;
    if (id) {
      setSelectedId(id);
    }
  };

  const handleDelete = useCallback(() => {
    if (!selectedRoutine) return;
    deleteRoutine({ routineId: selectedRoutine._id });
  }, [selectedRoutine, deleteRoutine]);

  const handleAddExercise = async (values: {
    name: string;
    sets: string;
    reps: string;
    trackSides: boolean;
    notes: string;
  }) => {
    if (!selectedId || !values.name.trim()) return;
    await addExercise({
      routineId: selectedId,
      name: values.name.trim(),
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      ...(values.trackSides ? { trackSides: true } : {}),
      ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
    });
  };

  const handleSaveEdit = async (
    exerciseId: Id<'fitness_exercises'>,
    values: { name: string; sets: string; reps: string; trackSides: boolean; notes: string },
  ) => {
    await updateExercise({
      exerciseId,
      name: values.name,
      sets: parseInt(values.sets) || 3,
      reps: parseInt(values.reps) || 10,
      trackSides: values.trackSides,
      notes: values.notes.trim(),
    });
  };

  const handleDeleteExercise = useCallback(
    (exercise: Exercise) => {
      deleteExercise({ exerciseId: exercise._id });
    },
    [deleteExercise],
  );

  const handleReorder = useCallback(
    (orderedKeys: string[]) => {
      reorderExercises({
        exercises: orderedKeys.map((id, index) => ({
          id: id as Id<'fitness_exercises'>,
          order: index,
        })),
      });
    },
    [reorderExercises],
  );

  const commitRename = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (selectedId && trimmed) {
        renameRoutine({ routineId: selectedId, name: trimmed });
      }
    },
    [selectedId, renameRoutine],
  );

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
