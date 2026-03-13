import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { t } from '../src/i18n';
import type { ExerciseFormValues } from './components/ExerciseForm';
import { DEFAULT_EXERCISE_VALUES, ExerciseForm } from './components/ExerciseForm';
import { SortableList } from './components/SortableList';

// ─── Types ────────────────────────────────────────────────────────────────────

type Routine = { _id: Id<'routines'>; name: string };
type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  order: number;
  routineId: Id<'routines'>;
  trackSides?: boolean;
  notes?: string;
};

const EXERCISE_HEIGHT = 68;

// ─── Routine selector rail ────────────────────────────────────────────────────

function RoutineRail({
  routines,
  selectedId,
  onSelect,
  onAdd,
}: {
  routines: Routine[];
  selectedId: Id<'routines'> | null;
  onSelect: (id: Id<'routines'>) => void;
  onAdd: () => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.railContent}
      style={styles.rail}
    >
      {routines.map((r) => (
        <TouchableOpacity
          key={r._id}
          style={[styles.railChip, r._id === selectedId && styles.railChipActive]}
          onPress={() => onSelect(r._id)}
        >
          <Text
            style={[styles.railChipText, r._id === selectedId && styles.railChipTextActive]}
            numberOfLines={1}
          >
            {r.name}
          </Text>
        </TouchableOpacity>
      ))}
      <TouchableOpacity style={styles.railAddBtn} onPress={onAdd}>
        <Text style={styles.railAddText}>＋</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

// ─── Exercise row ─────────────────────────────────────────────────────────────

function ExerciseRow({
  exercise,
  isDragging,
  onEdit,
  onDelete,
}: {
  exercise: Exercise;
  isDragging: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDragging]);

  // Keep backgroundColor in a plain style (not inside the worklet) so it
  // reliably resets when isDragging becomes false after a tap on ✏️/🗑️.
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.exerciseRow, isDragging && styles.exerciseRowDragging, animStyle]}>
      <View style={styles.dragHandle}>
        <Text style={styles.dragIcon}>☰</Text>
      </View>
      <View style={styles.exInfo}>
        <View style={styles.exNameRow}>
          <Text style={styles.exName} numberOfLines={1}>{exercise.name}</Text>
          {exercise.trackSides && (
            <Text style={styles.exSideBadge}>{t('routines.sides_badge')}</Text>
          )}
        </View>
        <Text style={styles.exMeta}>{exercise.sets} {t('routines.sets_x_reps')} {exercise.reps}</Text>
        {exercise.notes ? (
          <Text style={styles.exNotes} numberOfLines={1}>{exercise.notes}</Text>
        ) : null}
      </View>
      <TouchableOpacity style={styles.rowBtn} onPress={onEdit}>
        <Text style={styles.rowBtnText}>✏️</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.rowBtn} onPress={onDelete}>
        <Text style={styles.rowBtnText}>🗑️</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── Create routine modal ─────────────────────────────────────────────────────

function CreateRoutineModal({
  visible,
  onCreate,
  onClose,
}: {
  visible: boolean;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');

  const commit = () => {
    const t = name.trim();
    if (!t) return;
    onCreate(t);
    setName('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={styles.modalSheet}>
          <KeyboardAwareScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            keyboardShouldPersistTaps="handled"
            bottomOffset={0}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.modalTitle}>{t('routines.new_routine')}</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder={t('routines.new_routine_placeholder')}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={commit}
            />
            <TouchableOpacity
              style={[styles.saveBtn, !name.trim() && styles.saveBtnDisabled]}
              onPress={commit}
              disabled={!name.trim()}
            >
              <Text style={styles.saveBtnText}>{t('routines.create_routine')}</Text>
            </TouchableOpacity>
          </KeyboardAwareScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

// ─── Routine header (name + actions) ─────────────────────────────────────────

function RoutineHeader({
  routine,
  onRename,
  onDelete,
}: {
  routine: Routine;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <View style={styles.routineHeader}>
      <Text style={styles.routineName} numberOfLines={1}>{routine.name}</Text>
      <TouchableOpacity style={styles.headerAction} onPress={onRename}>
        <Text style={styles.headerActionText}>{t('common.rename')}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.headerActionDanger} onPress={onDelete}>
        <Text style={styles.headerActionDangerText}>{t('common.delete')}</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
// No props — this screen manages its own scoped state.
// Query subscriptions opened here:
//   1. api.routines.listAll         — reactive, user-scoped, O(routines)
//   2. api.routines.getExercises    — reactive, scoped to selectedRoutineId

export default function Routines() {
  const [selectedId, setSelectedId] = useState<Id<'routines'> | null>(null);
  const [editingId, setEditingId] = useState<Id<'exercises'> | null>(null);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [renamingRoutine, setRenamingRoutine] = useState(false);
  const [renameText, setRenameText] = useState('');

  const routinesData = useQuery(api.routines.listAll);
  const routines: Routine[] = routinesData ?? [];

  // Auto-select first routine when list loads or selected routine is deleted.
  useEffect(() => {
    if (!routinesData) return;
    if (selectedId === null && routinesData.length > 0) {
      setSelectedId(routinesData[0]._id);
    } else if (selectedId !== null && !routinesData.find(r => r._id === selectedId)) {
      setSelectedId(routinesData[0]?._id ?? null);
    }
  }, [routinesData, selectedId]);

  const selectedRoutine = routines.find(r => r._id === selectedId) ?? null;

  // Only subscribes when a routine is selected — avoids a dangling query.
  const exercises = useQuery(
    api.routines.getExercises,
    selectedId ? { routineId: selectedId } : 'skip',
  ) as Exercise[] | undefined;

  const createRoutine = useMutation(api.routines.createRoutine);
  const renameRoutine = useMutation(api.routines.renameRoutine);
  const deleteRoutine = useMutation(api.routines.deleteRoutine);
  const addExercise = useMutation(api.routines.addExercise);
  const updateExercise = useMutation(api.routines.updateExercise);
  const deleteExercise = useMutation(api.routines.deleteExercise);
  const reorderExercises = useMutation(api.routines.reorderExercises);

  const handleCreate = async (name: string) => {
    const id = await createRoutine({ name }) as Id<'routines'> | undefined;
    if (id) {
      setSelectedId(id);
    } else if (routinesData && routinesData.length > 0) {
      setSelectedId(routinesData[0]._id);
    }
  };

  const handleDelete = () => {
    if (!selectedRoutine) return;
    Alert.alert(
      t('routines.delete_routine_title'),
      t('routines.delete_routine_confirm').replace('{name}', selectedRoutine.name),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.delete'), style: 'destructive', onPress: () => deleteRoutine({ routineId: selectedRoutine._id }) },
      ],
    );
  };

  const startRename = () => {
    if (!selectedRoutine) return;
    setRenameText(selectedRoutine.name);
    setRenamingRoutine(true);
  };

  const commitRename = () => {
    const t = renameText.trim();
    if (selectedId && t) renameRoutine({ routineId: selectedId, name: t });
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
    } catch (err) {
      Alert.alert(
        t('routines.cannot_update_title'),
        err instanceof Error ? err.message : t('routines.cannot_update_fallback'),
      );
    }
  };

  const handleDeleteExercise = (ex: Exercise) => {
    Alert.alert(t('routines.delete_exercise_title'), t('routines.delete_exercise_confirm').replace('{name}', ex.name), [
      { text: t('common.cancel') },
      { text: t('common.delete'), style: 'destructive', onPress: () => deleteExercise({ exerciseId: ex._id }) },
    ]);
  };

  const handleReorder = useCallback(
    (orderedKeys: string[]) => {
      reorderExercises({
        exercises: orderedKeys.map((id, index) => ({
          id: id as Id<'exercises'>,
          order: index,
        })),
      });
    },
    [reorderExercises],
  );

  const editingExercise = exercises?.find(e => e._id === editingId);

  return (
    <KeyboardAwareScrollView
      style={styles.container}
      keyboardShouldPersistTaps="handled"
      bottomOffset={35 + 44}
    >
      <View style={styles.titleRow}>
        <Text style={styles.screenTitle}>{t('routines.title')}</Text>
      </View>

      {/* Routine rail */}
      <RoutineRail
        routines={routines}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onAdd={() => setCreateModalVisible(true)}
      />

      <CreateRoutineModal
        visible={createModalVisible}
        onCreate={handleCreate}
        onClose={() => setCreateModalVisible(false)}
      />

      {routines.length === 0 && (
        <Text style={styles.emptyState}>
          {t('routines.no_routines')}
        </Text>
      )}

      {selectedRoutine && !renamingRoutine && (
        <RoutineHeader
          routine={selectedRoutine}
          onRename={startRename}
          onDelete={handleDelete}
        />
      )}

      {renamingRoutine && (
        <View style={styles.renameRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={renameText}
            onChangeText={setRenameText}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={commitRename}
            onBlur={commitRename}
            selectTextOnFocus
          />
        </View>
      )}

      {/* Edit exercise form */}
      {editingExercise && (
        <View style={styles.editForm}>
          <ExerciseForm
            key={editingExercise._id}
            initialValues={{
              name: editingExercise.name,
              sets: String(editingExercise.sets),
              reps: String(editingExercise.reps),
              trackSides: editingExercise.trackSides ?? false,
              notes: editingExercise.notes ?? '',
            }}
            submitLabel={t('common.save')}
            onSubmit={handleSaveEdit}
            onCancel={() => setEditingId(null)}
            autoFocusName
          />
        </View>
      )}

      {/* Exercise list */}
      {exercises && exercises.length > 0 && (
        <SortableList
          data={exercises}
          itemHeight={EXERCISE_HEIGHT}
          keyExtractor={(e) => e._id}
          onReorder={handleReorder}
          renderItem={(exercise, isDragging) => (
            <ExerciseRow
              exercise={exercise}
              isDragging={isDragging}
              onEdit={() => setEditingId(exercise._id)}
              onDelete={() => handleDeleteExercise(exercise)}
            />
          )}
        />
      )}

      {selectedRoutine && exercises?.length === 0 && (
        <Text style={styles.emptyText}>{t('routines.no_exercises')}</Text>
      )}

      {/* Add exercise form (shown only when a routine is selected) */}
      {selectedRoutine && (
        <View style={styles.addForm}>
          <Text style={styles.addTitle}>{t('routines.new_exercise')}</Text>
          <ExerciseForm
            initialValues={DEFAULT_EXERCISE_VALUES}
            submitLabel={t('routines.add_exercise')}
            onSubmit={handleAddExercise}
          />
        </View>
      )}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 8 },
  screenTitle: { flex: 1, fontSize: 24, fontWeight: 'bold' },

  // Rail
  rail: { backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
  railContent: { paddingHorizontal: 12, paddingVertical: 10, gap: 8, flexDirection: 'row', alignItems: 'center' },
  railChip: {
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20,
    backgroundColor: '#f0f0f0', maxWidth: 140,
  },
  railChipActive: { backgroundColor: '#EEF2FF' },
  railChipText: { fontSize: 13, fontWeight: '600', color: '#555' },
  railChipTextActive: { color: '#4F46E5' },
  railAddBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#4F46E5', alignItems: 'center', justifyContent: 'center',
  },
  railAddText: { fontSize: 18, color: '#fff', lineHeight: 22 },

  // Routine header
  routineHeader: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 12, gap: 8,
  },
  routineName: { flex: 1, fontSize: 18, fontWeight: '700', color: '#1a1a1a' },
  headerAction: {
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 6, backgroundColor: '#f3f4f6',
  },
  headerActionText: { fontSize: 12, color: '#4F46E5', fontWeight: '600' },
  headerActionDanger: {
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 6, backgroundColor: '#FEF2F2',
  },
  headerActionDangerText: { fontSize: 12, color: '#EF4444', fontWeight: '600' },
  renameRow: { paddingHorizontal: 16, paddingBottom: 8 },

  // Exercise rows
  exerciseRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#fff', marginHorizontal: 12, marginVertical: 2,
    borderRadius: 8, paddingVertical: 8, paddingHorizontal: 4,
    borderWidth: 1, borderColor: '#eee', height: EXERCISE_HEIGHT - 4,
  },
  exerciseRowDragging: { backgroundColor: '#f0f4ff' },
  dragHandle: { padding: 8 },
  dragIcon: { fontSize: 18, color: '#bbb' },
  exInfo: { flex: 1, marginLeft: 4 },
  exNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  exName: { fontSize: 15, fontWeight: '600', color: '#1a1a1a', flexShrink: 1 },
  exSideBadge: {
    fontSize: 10, fontWeight: '700', color: '#4F46E5',
    backgroundColor: '#EEF2FF', borderRadius: 4,
    paddingHorizontal: 5, paddingVertical: 1,
  },
  exMeta: { fontSize: 12, color: '#888', marginTop: 2 },
  exNotes: { fontSize: 11, color: '#aaa', marginTop: 1, fontStyle: 'italic' },
  rowBtn: { padding: 8 },
  rowBtnText: { fontSize: 16 },

  // Edit form
  editForm: {
    margin: 12, padding: 12, backgroundColor: '#fff',
    borderRadius: 8, borderWidth: 1, borderColor: '#4F46E5',
  },

  // Add form
  addForm: {
    margin: 12, marginTop: 16, padding: 12,
    backgroundColor: '#fff', borderRadius: 8, borderWidth: 1, borderColor: '#ddd',
  },
  addTitle: { fontSize: 15, fontWeight: '600', marginBottom: 8, color: '#444' },

  // Shared inputs
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  input: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 6,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, backgroundColor: '#fafafa',
  },
  numInput: { width: 56, textAlign: 'center' },
  label: { fontSize: 13, color: '#666' },

  // Buttons
  btnRow: { flexDirection: 'row', gap: 8 },
  saveBtn: {
    marginTop: 10, backgroundColor: '#4F46E5',
    borderRadius: 6, paddingVertical: 10, alignItems: 'center',
  },
  saveBtnDisabled: { opacity: 0.4 },
  saveBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  cancelBtn: { marginTop: 10, flex: 1, alignItems: 'center', paddingVertical: 10 },
  cancelBtnText: { color: '#888', fontSize: 14 },

  // Track-sides toggle
  toggleRow: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', marginTop: 10, paddingVertical: 4,
  },
  toggleLabelCol: { flex: 1, marginRight: 8 },
  toggleLabel: { fontSize: 13, color: '#444', lineHeight: 17 },

  // Notes input
  notesInput: { marginTop: 8, minHeight: 56, textAlignVertical: 'top' },

  // Empty states
  emptyState: {
    textAlign: 'center', color: '#aaa', marginTop: 40, lineHeight: 22,
    fontSize: 14, paddingHorizontal: 32,
  },
  emptyText: { textAlign: 'center', color: '#aaa', marginTop: 24, marginBottom: 8, fontSize: 14 },

  // Modal
  overlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center', alignItems: 'center',
  },
  modalSheet: {
    width: '80%', backgroundColor: '#fff', borderRadius: 12,
    padding: 20, gap: 12,
  },
  modalScroll: {
    width: '100%',
  },
  modalScrollContent: {
    paddingBottom: 16,
  },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#1a1a1a' },
});
