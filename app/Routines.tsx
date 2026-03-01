import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { useKeyboardAction } from './components/KeyboardToolbar';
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
            <Text style={styles.exSideBadge}>I/D</Text>
          )}
        </View>
        <Text style={styles.exMeta}>{exercise.sets} series × {exercise.reps} reps</Text>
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

// ─── Edit exercise form ───────────────────────────────────────────────────────

function EditExerciseForm({
  exercise,
  onSave,
  onCancel,
}: {
  exercise: Exercise;
  onSave: (name: string, sets: number, reps: number, trackSides: boolean, notes: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(exercise.name);
  const [sets, setSets] = useState(String(exercise.sets));
  const [reps, setReps] = useState(String(exercise.reps));
  const [trackSides, setTrackSides] = useState(exercise.trackSides ?? false);
  const [notes, setNotes] = useState(exercise.notes ?? '');

  useKeyboardAction('Guardar', () => {
    Keyboard.dismiss();
    onSave(name, parseInt(sets) || 3, parseInt(reps) || 10, trackSides, notes);
  });

  return (
    <View style={styles.editForm}>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Nombre del ejercicio"
        autoFocus
      />
      <View style={styles.row}>
        <Text style={styles.label}>Series</Text>
        <TextInput
          style={[styles.input, styles.numInput]}
          value={sets}
          onChangeText={setSets}
          keyboardType="number-pad"
        />
        <Text style={styles.label}>Reps</Text>
        <TextInput
          style={[styles.input, styles.numInput]}
          value={reps}
          onChangeText={setReps}
          keyboardType="number-pad"
        />
      </View>
      <View style={styles.toggleRow}>
        <View style={styles.toggleLabelCol}>
          <Text style={styles.toggleLabel}>Registrar izq. y der. por separado</Text>
        </View>
        <Switch
          value={trackSides}
          onValueChange={setTrackSides}
          trackColor={{ true: '#4F46E5' }}
          thumbColor={trackSides ? '#fff' : '#f4f3f4'}
        />
      </View>
      <TextInput
        style={[styles.input, styles.notesInput]}
        value={notes}
        onChangeText={setNotes}
        placeholder="Notas (opcional)"
        multiline
        numberOfLines={2}
      />
      <View style={styles.btnRow}>
        <TouchableOpacity
          style={[styles.saveBtn, { flex: 1 }]}
          onPress={() => onSave(name, parseInt(sets) || 3, parseInt(reps) || 10, trackSides, notes)}
        >
          <Text style={styles.saveBtnText}>Guardar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel}>
          <Text style={styles.cancelBtnText}>Cancelar</Text>
        </TouchableOpacity>
      </View>
    </View>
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
          <Text style={styles.modalTitle}>Nueva rutina</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Ej. Push A, Piernas, Full Body…"
            autoFocus
            returnKeyType="done"
            onSubmitEditing={commit}
          />
          <TouchableOpacity
            style={[styles.saveBtn, !name.trim() && styles.saveBtnDisabled]}
            onPress={commit}
            disabled={!name.trim()}
          >
            <Text style={styles.saveBtnText}>Crear rutina</Text>
          </TouchableOpacity>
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
        <Text style={styles.headerActionText}>Renombrar</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.headerActionDanger} onPress={onDelete}>
        <Text style={styles.headerActionDangerText}>Eliminar</Text>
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
  const [newName, setNewName] = useState('');
  const [newSets, setNewSets] = useState('3');
  const [newReps, setNewReps] = useState('10');
  const [newTrackSides, setNewTrackSides] = useState(false);
  const [newNotes, setNewNotes] = useState('');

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
      'Eliminar rutina',
      `¿Eliminar "${selectedRoutine.name}" y todos sus ejercicios?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: () => deleteRoutine({ routineId: selectedRoutine._id }) },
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

  const handleAddExercise = async () => {
    if (!selectedId || !newName.trim()) return;
    await addExercise({
      routineId: selectedId,
      name: newName.trim(),
      sets: parseInt(newSets) || 3,
      reps: parseInt(newReps) || 10,
      ...(newTrackSides ? { trackSides: true } : {}),
      ...(newNotes.trim() ? { notes: newNotes.trim() } : {}),
    });
    setNewName('');
    setNewNotes('');
    setNewTrackSides(false);
  };

  const handleSaveEdit = async (name: string, sets: number, reps: number, trackSides: boolean, notes: string) => {
    if (!editingId) return;
    await updateExercise({
      exerciseId: editingId,
      name,
      sets,
      reps,
      trackSides,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    setEditingId(null);
  };

  const handleDeleteExercise = (ex: Exercise) => {
    Alert.alert('Eliminar', `¿Eliminar "${ex.name}"?`, [
      { text: 'Cancelar' },
      { text: 'Eliminar', style: 'destructive', onPress: () => deleteExercise({ exerciseId: ex._id }) },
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
    <View style={{ flex: 1 }}>
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 70}
    >
    <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text style={styles.screenTitle}>Mis Rutinas</Text>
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
          Sin rutinas.{'\n'}Pulsa ＋ para crear tu primera rutina.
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
        <EditExerciseForm
          exercise={editingExercise}
          onSave={handleSaveEdit}
          onCancel={() => setEditingId(null)}
        />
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
        <Text style={styles.emptyText}>Sin ejercicios. Añade uno abajo.</Text>
      )}

      {/* Add exercise form (shown only when a routine is selected) */}
      {selectedRoutine && (
        <View style={styles.addForm}>
          <Text style={styles.addTitle}>+ Nuevo ejercicio</Text>
          <TextInput
            style={styles.input}
            value={newName}
            onChangeText={setNewName}
            placeholder="Nombre del ejercicio"
            returnKeyType="done"
            onSubmitEditing={handleAddExercise}
          />
          <View style={styles.row}>
            <Text style={styles.label}>Series</Text>
            <TextInput
              style={[styles.input, styles.numInput]}
              value={newSets}
              onChangeText={setNewSets}
              keyboardType="number-pad"
            />
            <Text style={styles.label}>Reps</Text>
            <TextInput
              style={[styles.input, styles.numInput]}
              value={newReps}
              onChangeText={setNewReps}
              keyboardType="number-pad"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleLabelCol}>
              <Text style={styles.toggleLabel}>Registrar izq. y der. por separado</Text>
            </View>
            <Switch
              value={newTrackSides}
              onValueChange={setNewTrackSides}
              trackColor={{ true: '#4F46E5' }}
              thumbColor={newTrackSides ? '#fff' : '#f4f3f4'}
            />
          </View>
          <TextInput
            style={[styles.input, styles.notesInput]}
            value={newNotes}
            onChangeText={setNewNotes}
            placeholder="Notas (opcional)"
            multiline
            numberOfLines={2}
          />
          <TouchableOpacity
            style={[styles.saveBtn, !newName.trim() && styles.saveBtnDisabled]}
            onPress={handleAddExercise}
            disabled={!newName.trim()}
          >
            <Text style={styles.saveBtnText}>Añadir ejercicio</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
    </KeyboardAvoidingView>
    </View>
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
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#1a1a1a' },
});
