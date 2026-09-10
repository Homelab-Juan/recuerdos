import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { DEFAULT_EXERCISE_VALUES, ExerciseForm } from '@/domains/workouts';
import { useFontScale } from '@/shared/hooks';
import { t } from '@/i18n';
import type { Exercise } from '@/domains/routines/types/routine.types';
import type { ExerciseId } from '@/lib/types/branded';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { IconButton, EmptyState, ScreenSkeleton, ThemedCard, ThemedFrame, TitleM, Input } from '@/shared/ui/components';
import { Alert, View } from 'react-native';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import React, { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react-native';
import { RoutineRail } from './components/RoutineRail';
import { ExerciseRow } from './components/ExerciseRow';
import { CreateRoutineModal } from './components/CreateRoutineModal';
import { EditExerciseModal } from './components/EditExerciseModal';
import { SortableList } from '@/shared/ui/components/SortableList';
import { useRoutines } from './hooks';

const EXERCISE_HEIGHT = 76;

export function RoutinesScreen() {
  const fontScale = useFontScale();
  const {
    routines,
    isLoading,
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
  } = useRoutines();
  const [editingId, setEditingId] = useState<ExerciseId | null>(null);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const { showConfirm } = useConfirm();
  const [renamingRoutine, setRenamingRoutine] = useState(false);
  const [renameText, setRenameText] = useState('');
  const { colors } = useTheme();

  const onDeleteRoutine = () => {
    if (!selectedRoutine) return;
    showConfirm({
      title: t('routines.delete_routine_title'),
      message: t('routines.delete_routine_confirm').replace('{name}', selectedRoutine.name),
      confirmLabel: t('common.delete'),
      destructive: true,
      onConfirm: () => handleDelete(),
    });
  };

  const startRename = () => {
    if (!selectedRoutine) return;
    setRenameText(selectedRoutine.name);
    setRenamingRoutine(true);
  };

  const onCommitRename = () => {
    const trimmed = renameText.trim();
    if (trimmed) {
      commitRename(renameText);
    }
    setRenamingRoutine(false);
  };

  const onSaveEdit = async ({ name, sets, reps, trackSides, notes }: { name: string; sets: string; reps: string; trackSides: boolean; notes: string }) => {
    if (!editingId) return;
    try {
      await handleSaveEdit(editingId, { name, sets, reps, trackSides, notes });
      setEditingId(null);
    } catch (error) {
      Alert.alert(t('routines.cannot_update_title'), resolveErrorMessage(error));
    }
  };

  const onDeleteExercise = (exercise: Exercise) => {
    showConfirm({
      title: t('routines.delete_exercise_title'),
      message: t('routines.delete_exercise_confirm').replace('{name}', exercise.name),
      confirmLabel: t('common.delete'),
      destructive: true,
      onConfirm: () => handleDeleteExercise(exercise),
    });
  };

  const editingExercise = exercises?.find((exercise) => exercise.id === editingId) ?? null;

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <Stack space={16}>
        <RoutineRail routines={routines} selectedId={selectedId} onSelect={setSelectedId} onAdd={() => setCreateModalVisible(true)}>
          {selectedRoutine ? (
            <>
              <IconButton
                icon={<Pencil size={18} />}
                tone="edit"
                onPress={startRename}
                accessibilityLabel={t('common.rename')}
              />
              <IconButton
                icon={<Trash2 size={18} />}
                tone="danger"
                onPress={onDeleteRoutine}
                accessibilityLabel={t('common.delete')}
              />
            </>
          ) : null}
        </RoutineRail>
        {renamingRoutine ? (
          <Input
            value={renameText}
            onChangeText={setRenameText}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={onCommitRename}
            onBlur={onCommitRename}
            selectTextOnFocus
            style={{ borderColor: colors.border, backgroundColor: colors.card }}
          />
        ) : null}
        <CreateRoutineModal visible={createModalVisible} onCreate={handleCreate} onClose={() => setCreateModalVisible(false)} />
        <EditExerciseModal
          visible={Boolean(editingExercise)}
          exercise={editingExercise}
          onSave={onSaveEdit}
          onClose={() => setEditingId(null)}
        />

        {isLoading ? <ScreenSkeleton rows={3} showHeader={false} /> : routines.length === 0 ? <EmptyState title={t('routines.no_routines')} /> : null}

        {exercises && exercises.length > 0 ? (
          <ThemedFrame contentStyle={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <SortableList
              data={exercises}
              itemHeight={Math.round(EXERCISE_HEIGHT * fontScale)}
              keyExtractor={(exercise) => exercise.id}
              onReorder={handleReorder}
              renderItem={(exercise, isDragging, index, count) => (
                <View style={{ paddingVertical: 6 }}>
                  <ExerciseRow
                    exercise={exercise}
                    isDragging={isDragging}
                    showDivider={index < count - 1}
                    onEdit={() => setEditingId(exercise.id)}
                    onDelete={() => onDeleteExercise(exercise)}
                  />
                </View>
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
