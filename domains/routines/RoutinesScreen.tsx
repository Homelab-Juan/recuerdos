import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import type { Exercise, Routine } from '@/domains/routines/types/routine.types';
import { DEFAULT_EXERCISE_VALUES, ExerciseForm } from '@/domains/workouts';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useFontScale } from '@/shared/hooks';
import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { Button, EmptyState, ScreenHeader, ThemedCard, ThemedFrame, TitleM, Input } from '@/shared/ui/components';
import { View , Alert } from 'react-native';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react-native';
import { RoutineRail } from './components/RoutineRail';
import { ExerciseRow } from './components/ExerciseRow';
import { CreateRoutineModal } from './components/CreateRoutineModal';
import { EditExerciseModal } from './components/EditExerciseModal';
import { SortableList } from '@/shared/ui/components/SortableList';

const EXERCISE_HEIGHT = 76;

export function RoutinesScreen() {
  const fontScale = useFontScale();
  const [selectedId, setSelectedId] = useState<Id<'fitness_routines'> | null>(null);
  const [editingId, setEditingId] = useState<Id<'fitness_exercises'> | null>(null);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [renamingRoutine, setRenamingRoutine] = useState(false);
  const [renameText, setRenameText] = useState('');
  const { colors } = useTheme();

  const routinesData = useCachedQuery(api.workout.routines.listAll);
  const routines: Routine[] = routinesData ?? [];

  useEffect(() => {
    if (!routinesData) return;
    if (selectedId === null && routinesData.length > 0) {
      setSelectedId(routinesData[0]._id);
    } else if (selectedId !== null && !routinesData.find((routine) => routine._id === selectedId)) {
      setSelectedId(routinesData[0]?._id ?? null);
    }
  }, [routinesData, selectedId]);

  const selectedRoutine = routines.find((routine) => routine._id === selectedId) ?? null;
  const exercises = useCachedQuery(api.workout.routines.getExercises, selectedId ? { routineId: selectedId } : 'skip') as Exercise[] | undefined;

  const createRoutine = useConvexMutation(api.workout.routines.createRoutine);
  const renameRoutine = useConvexMutation(api.workout.routines.renameRoutine);
  const deleteRoutine = useConvexMutation(api.workout.routines.deleteRoutine);
  const addExercise = useConvexMutation(api.workout.routines.addExercise);
  const updateExercise = useConvexMutation(api.workout.routines.updateExercise);
  const deleteExercise = useConvexMutation(api.workout.routines.deleteExercise);
  const reorderExercises = useConvexMutation(api.workout.routines.reorderExercises);

  const handleCreate = async (name: string) => {
    const id = await createRoutine({ name }) as Id<'fitness_routines'> | undefined;
    if (id) {
      setSelectedId(id);
    }
  };

  const handleDelete = () => {
    if (!selectedRoutine) return;
    Alert.alert(t('routines.delete_routine_title'), t('routines.delete_routine_confirm').replace('{name}', selectedRoutine.name), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => deleteRoutine({ routineId: selectedRoutine._id }) },
    ]);
  };

  const startRename = () => {
    if (!selectedRoutine) return;
    setRenameText(selectedRoutine.name);
    setRenamingRoutine(true);
  };

  const commitRename = () => {
    const trimmed = renameText.trim();
    if (selectedId && trimmed) {
      renameRoutine({ routineId: selectedId, name: trimmed });
    }
    setRenamingRoutine(false);
  };

  const handleAddExercise = async ({ name, sets, reps, trackSides, notes }: { name: string; sets: string; reps: string; trackSides: boolean; notes: string }) => {
    if (!selectedId || !name.trim()) return;
    await addExercise({
      routineId: selectedId,
      name: name.trim(),
      sets: parseInt(sets) || 3,
      reps: parseInt(reps) || 10,
      ...(trackSides ? { trackSides: true } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  const handleSaveEdit = async ({ name, sets, reps, trackSides, notes }: { name: string; sets: string; reps: string; trackSides: boolean; notes: string }) => {
    if (!editingId) return;
    try {
      await updateExercise({
        exerciseId: editingId,
        name,
        sets: parseInt(sets) || 3,
        reps: parseInt(reps) || 10,
        trackSides,
        notes: notes.trim(),
      });
      setEditingId(null);
    } catch (error) {
      Alert.alert(t('routines.cannot_update_title'), resolveErrorMessage(error));
    }
  };

  const handleDeleteExercise = (exercise: Exercise) => {
    Alert.alert(t('routines.delete_exercise_title'), t('routines.delete_exercise_confirm').replace('{name}', exercise.name), [
      { text: t('common.cancel') },
      { text: t('common.delete'), style: 'destructive', onPress: () => deleteExercise({ exerciseId: exercise._id }) },
    ]);
  };

  const handleReorder = useCallback((orderedKeys: string[]) => {
    reorderExercises({
      exercises: orderedKeys.map((id, index) => ({ id: id as Id<'fitness_exercises'>, order: index })),
    });
  }, [reorderExercises]);

  const editingExercise = exercises?.find((exercise) => exercise._id === editingId) ?? null;

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <Stack space={16}>
        <ScreenHeader title={t('tabs.routines')} variant="title" />

        <RoutineRail routines={routines} selectedId={selectedId} onSelect={setSelectedId} onAdd={() => setCreateModalVisible(true)} />
        <CreateRoutineModal visible={createModalVisible} onCreate={handleCreate} onClose={() => setCreateModalVisible(false)} />
        <EditExerciseModal
          visible={Boolean(editingExercise)}
          exercise={editingExercise}
          onSave={handleSaveEdit}
          onClose={() => setEditingId(null)}
        />

        {routines.length === 0 ? <EmptyState title={t('routines.no_routines')} /> : null}

        {selectedRoutine ? (
          <ThemedCard>
            <Stack space={12}>
              <View style={{ width: '100%' }}>
                <TitleM numberOfLines={3} style={{ flexShrink: 1 }}>{selectedRoutine.name}</TitleM>
              </View>
              <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap' }}>
                <Button
                  label={t('common.rename')}
                  leftIcon={<Pencil size={16} />}
                  onPress={startRename}
                  fullWidth={false}
                  className="px-3"
                  variant="edit"
                />
                <Button
                  label={t('common.delete')}
                  leftIcon={<Trash2 size={16} />}
                  onPress={handleDelete}
                  fullWidth={false}
                  className="px-3"
                  variant="danger"
                />
              </View>
              {renamingRoutine ? (
                <Input
                  value={renameText}
                  onChangeText={setRenameText}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={commitRename}
                  onBlur={commitRename}
                  selectTextOnFocus
                  style={{ borderColor: colors.border, backgroundColor: colors.card }}
                />
              ) : null}
            </Stack>
          </ThemedCard>
        ) : null}

        {exercises && exercises.length > 0 ? (
          <ThemedFrame contentStyle={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <SortableList
              data={exercises}
              itemHeight={Math.round(EXERCISE_HEIGHT * fontScale)}
              keyExtractor={(exercise) => exercise._id}
              onReorder={handleReorder}
              renderItem={(exercise, isDragging, index, count) => (
                <ExerciseRow
                  exercise={exercise}
                  isDragging={isDragging}
                  showDivider={index < count - 1}
                  onEdit={() => setEditingId(exercise._id)}
                  onDelete={() => handleDeleteExercise(exercise)}
                />
              )}
            />
          </ThemedFrame>
        ) : null}

        {selectedRoutine && exercises?.length === 0 ? <EmptyState title={t('routines.no_exercises')} /> : null}

        {selectedRoutine ? (
          <ThemedCard>
            <Stack space={12}>
              <TitleM>{t('routines.new_exercise')}</TitleM>
              <ExerciseForm initialValues={DEFAULT_EXERCISE_VALUES} submitLabel={t('routines.add_exercise')} onSubmit={handleAddExercise} />
            </Stack>
          </ThemedCard>
        ) : null}
      </Stack>
    </Screen>
  );
}
