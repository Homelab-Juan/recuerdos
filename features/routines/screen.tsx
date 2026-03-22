import { SortableList } from '@/components/ui/SortableList';
import type { Exercise, Routine } from '@/features/routines/types/routine.types';
import type { ExerciseFormValues } from '@/features/workouts/components/ExerciseForm';
import { DEFAULT_EXERCISE_VALUES, ExerciseForm } from '@/features/workouts/components/ExerciseForm';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { Body, EmptyState, Input, Modal, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { V } from '@/ui/theme/victorianTokens';
import { OrnateCard, OrnateFrame } from '@/ui/victorian';
import { GripVertical, Pencil, Plus, Trash2 } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

const EXERCISE_HEIGHT = 76;

type VictorianButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  leftIcon?: React.ReactNode;
  className?: string;
  tint?: string;
};

function VictorianButton({ label, onPress, disabled, leftIcon, className, tint }: VictorianButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`min-h-11 flex-row items-center justify-center gap-2 px-4 ${className ?? ''}`}
      style={[styles.victorianButtonOuter, tint ? { backgroundColor: tint } : undefined, disabled ? { opacity: 0.6 } : undefined]}
    >
      <View pointerEvents="none" style={[styles.victorianButtonMid, tint ? { borderColor: 'rgba(0,0,0,0.12)' } : undefined]} />
      <View pointerEvents="none" style={[styles.victorianButtonInner, tint ? { borderColor: 'rgba(0,0,0,0.07)' } : undefined]} />
      <View className="flex-row items-center gap-2">
        {leftIcon}
        <Text style={styles.victorianButtonLabel}>{label}</Text>
      </View>
    </Pressable>
  );
}

type VictorianIconButtonProps = {
  onPress: () => void;
  icon: React.ReactNode;
  tint?: string;
};

function VictorianIconButton({ onPress, icon, tint }: VictorianIconButtonProps) {
  return (
    <Pressable onPress={onPress} className="min-h-11 min-w-11 items-center justify-center px-3" style={[styles.victorianButtonOuter, tint ? { backgroundColor: tint } : undefined]}>
      <View pointerEvents="none" style={[styles.victorianButtonMid, tint ? { borderColor: 'rgba(0,0,0,0.12)' } : undefined]} />
      <View pointerEvents="none" style={[styles.victorianButtonInner, tint ? { borderColor: 'rgba(0,0,0,0.07)' } : undefined]} />
      {icon}
    </Pressable>
  );
}

function RoutineRail({ routines, selectedId, onSelect, onAdd }: { routines: Routine[]; selectedId: Id<'routines'> | null; onSelect: (id: Id<'routines'>) => void; onAdd: () => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 4, gap: 10 }}>
      <VictorianIconButton icon={<Plus size={18} color={V.text} />} onPress={onAdd} />
      {routines.map((routine) => {
        const active = routine._id === selectedId;
        return (
          <Pressable
            key={routine._id}
            onPress={() => onSelect(routine._id)}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 999,
              backgroundColor: active ? V.creamDark : V.creamLight,
              borderWidth: 2,
              borderColor: V.goldDark,
              maxWidth: 160,
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <View pointerEvents="none" style={styles.railPillMid} />
            <View pointerEvents="none" style={styles.railPillInner} />
            <Body style={{ color: V.text }} numberOfLines={1}>{routine.name}</Body>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function ExerciseRow({ exercise, isDragging, showDivider, onEdit, onDelete }: { exercise: Exercise; isDragging: boolean; showDivider: boolean; onEdit: () => void; onDelete: () => void }) {
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <View
        style={{
          backgroundColor: isDragging ? V.creamDark : V.creamLight,
          borderBottomWidth: showDivider ? 1 : 0,
          borderBottomColor: `${V.gold}66`,
          paddingVertical: 6,
          paddingHorizontal: 8,
        }}
      >
        <View className="flex-row items-center gap-3">
          <GripVertical size={18} color={V.textMuted} />
          <View className="flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              <TitleM numberOfLines={1}>{exercise.name}</TitleM>
              {exercise.trackSides ? (
                <View style={styles.sidesBadge}>
                  <Text style={styles.sidesBadgeText}>{t('routines.sides_badge')}</Text>
                </View>
              ) : null}
            </View>
            <Body color="subtext" numberOfLines={1}>
              {exercise.sets} {t('routines.sets_x_reps')} {exercise.reps}
              {exercise.notes ? ` • ${exercise.notes}` : ''}
            </Body>
          </View>
          <View className="flex-row gap-2">
            <VictorianIconButton icon={<Pencil size={16} color={V.text} />} onPress={onEdit} tint="#E0F2F1" />
            <VictorianIconButton icon={<Trash2 size={16} color={V.text} />} onPress={onDelete} tint="#FCE4EC" />
          </View>
        </View>
      </View>
    </Animated.View>
  );
}

function CreateRoutineModal({ visible, onCreate, onClose }: { visible: boolean; onCreate: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');

  const commit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreate(trimmed);
    setName('');
    onClose();
  };

  return (
    <Modal visible={visible} onClose={onClose}>
      <Stack space={12}>
        <TitleM>{t('routines.new_routine')}</TitleM>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={t('routines.new_routine_placeholder')}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={commit}
          style={{ borderColor: V.gold, backgroundColor: V.cream }}
        />
        <VictorianButton label={t('routines.create_routine')} onPress={commit} disabled={!name.trim()} tint="#E0F2F1" />
      </Stack>
    </Modal>
  );
}

function EditExerciseModal({
  visible,
  exercise,
  onSave,
  onClose,
}: {
  visible: boolean;
  exercise: Exercise | null;
  onSave: (values: ExerciseFormValues) => void;
  onClose: () => void;
}) {
  if (!exercise) return null;

  return (
    <Modal visible={visible} onClose={onClose}>
      <Stack space={12}>
        <TitleM>{t('common.edit')}</TitleM>
        <ExerciseForm
          key={exercise._id}
          initialValues={{
            name: exercise.name,
            sets: String(exercise.sets),
            reps: String(exercise.reps),
            trackSides: exercise.trackSides ?? false,
            notes: exercise.notes ?? '',
          }}
          submitLabel={t('common.save')}
          onSubmit={onSave}
          onCancel={onClose}
          autoFocusName
        />
      </Stack>
    </Modal>
  );
}

export function RoutinesScreen() {
  const [selectedId, setSelectedId] = useState<Id<'routines'> | null>(null);
  const [editingId, setEditingId] = useState<Id<'exercises'> | null>(null);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [renamingRoutine, setRenamingRoutine] = useState(false);
  const [renameText, setRenameText] = useState('');

  const routinesData = useCachedQuery(api.routines.listAll);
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
  const exercises = useCachedQuery(api.routines.getExercises, selectedId ? { routineId: selectedId } : 'skip') as Exercise[] | undefined;

  const createRoutine = useConvexMutation(api.routines.createRoutine);
  const renameRoutine = useConvexMutation(api.routines.renameRoutine);
  const deleteRoutine = useConvexMutation(api.routines.deleteRoutine);
  const addExercise = useConvexMutation(api.routines.addExercise);
  const updateExercise = useConvexMutation(api.routines.updateExercise);
  const deleteExercise = useConvexMutation(api.routines.deleteExercise);
  const reorderExercises = useConvexMutation(api.routines.reorderExercises);

  const handleCreate = async (name: string) => {
    const id = await createRoutine({ name }) as Id<'routines'> | undefined;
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

  const handleAddExercise = async ({ name, sets, reps, trackSides, notes }: ExerciseFormValues) => {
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

  const handleSaveEdit = async ({ name, sets, reps, trackSides, notes }: ExerciseFormValues) => {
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
      Alert.alert(t('routines.cannot_update_title'), error instanceof Error ? error.message : t('routines.cannot_update_fallback'));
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
      exercises: orderedKeys.map((id, index) => ({ id: id as Id<'exercises'>, order: index })),
    });
  }, [reorderExercises]);

  const editingExercise = exercises?.find((exercise) => exercise._id === editingId) ?? null;

  return (
    <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: 'transparent' }} keyboardShouldPersistTaps="handled" bottomOffset={79} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Stack space={16}>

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
          <OrnateCard>
            <Stack space={12}>
              <View style={{ width: '100%' }}>
                <TitleM numberOfLines={3} style={{ flexShrink: 1 }}>{selectedRoutine.name}</TitleM>
              </View>
              <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap' }}>
                <VictorianButton
                  label={t('common.rename')}
                  leftIcon={<Pencil size={16} color={V.text} />}
                  onPress={startRename}
                  className="px-3"
                  tint="#E0F2F1"
                />
                <VictorianButton
                  label={t('common.delete')}
                  leftIcon={<Trash2 size={16} color={V.text} />}
                  onPress={handleDelete}
                  className="px-3"
                  tint="#FCE4EC"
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
                  style={{ borderColor: V.gold, backgroundColor: V.cream }}
                />
              ) : null}
            </Stack>
          </OrnateCard>
        ) : null}

        {exercises && exercises.length > 0 ? (
          <OrnateFrame contentStyle={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <SortableList
              data={exercises}
              itemHeight={EXERCISE_HEIGHT}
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
          </OrnateFrame>
        ) : null}

        {selectedRoutine && exercises?.length === 0 ? <EmptyState title={t('routines.no_exercises')} /> : null}

        {selectedRoutine ? (
          <OrnateCard>
            <Stack space={12}>
              <TitleM>{t('routines.new_exercise')}</TitleM>
              <ExerciseForm initialValues={DEFAULT_EXERCISE_VALUES} submitLabel={t('routines.add_exercise')} onSubmit={handleAddExercise} />
            </Stack>
          </OrnateCard>
        ) : null}
      </Stack>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  victorianButtonOuter: {
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 12,
    backgroundColor: V.creamLight,
    position: 'relative',
    overflow: 'hidden',
  },
  victorianButtonMid: {
    position: 'absolute',
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
    borderWidth: 1,
    borderColor: V.gold,
    borderRadius: 10,
  },
  victorianButtonInner: {
    position: 'absolute',
    top: 4,
    right: 4,
    bottom: 4,
    left: 4,
    borderWidth: 1,
    borderColor: V.creamDark,
    borderRadius: 8,
  },
  victorianButtonLabel: {
    color: V.text,
    fontFamily: 'Georgia',
    fontWeight: '600',
  },
  sidesBadge: {
    borderWidth: 1.5,
    borderColor: V.goldDark,
    borderRadius: 999,
    backgroundColor: V.cream,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sidesBadgeText: {
    color: V.textMuted,
    fontFamily: 'Georgia',
    fontWeight: '600',
    fontSize: 11,
  },
  railPillMid: {
    position: 'absolute',
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
    borderWidth: 1,
    borderColor: V.gold,
    borderRadius: 999,
  },
  railPillInner: {
    position: 'absolute',
    top: 4,
    right: 4,
    bottom: 4,
    left: 4,
    borderWidth: 1,
    borderColor: V.creamDark,
    borderRadius: 999,
  },
});
