import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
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
import { RoutinePickerModal } from './components/RoutinePickerModal';
import { SortableList } from './components/SortableList';

const DAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DAYS_FULL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const EXERCISE_HEIGHT = 68;

type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  order: number;
  routineDayId: Id<'routineDays'>;
};

// ─── Animated tab underline ───────────────────────────────────────────────────
function DayTabs({
  selected,
  onChange,
}: {
  selected: number;
  onChange: (d: number) => void;
}) {
  return (
    <View style={styles.tabs}>
      {DAYS_SHORT.map((d, i) => (
        <TouchableOpacity key={i} style={styles.tab} onPress={() => onChange(i)}>
          <Text style={[styles.tabText, i === selected && styles.tabTextActive]}>{d}</Text>
          {i === selected && <View style={styles.tabUnderline} />}
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ─── Single exercise row ──────────────────────────────────────────────────────
function ExerciseRow({
  exercise,
  isDragging,
  onEdit,
  onDelete,
  onMove,
}: {
  exercise: Exercise;
  isDragging: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onMove: () => void;
}) {
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withSpring(isDragging ? 1.03 : 1, { damping: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDragging]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    backgroundColor: isDragging ? '#f0f4ff' : '#fff',
  }));

  return (
    <Animated.View style={[styles.exerciseRow, animStyle]}>
      <View style={styles.dragHandle}>
        <Text style={styles.dragIcon}>☰</Text>
      </View>
      <View style={styles.exInfo}>
        <Text style={styles.exName} numberOfLines={1}>{exercise.name}</Text>
        <Text style={styles.exMeta}>{exercise.sets} series × {exercise.reps} reps</Text>
      </View>
      <TouchableOpacity style={styles.rowBtn} onPress={onEdit}>
        <Text style={styles.rowBtnText}>✏️</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.rowBtn} onPress={onMove}>
        <Text style={styles.rowBtnText}>📤</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.rowBtn} onPress={onDelete}>
        <Text style={styles.rowBtnText}>🗑️</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── Edit exercise modal (inline) ─────────────────────────────────────────────
function EditExerciseForm({
  exercise,
  onSave,
  onCancel,
}: {
  exercise: Exercise;
  onSave: (name: string, sets: number, reps: number) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(exercise.name);
  const [sets, setSets] = useState(String(exercise.sets));
  const [reps, setReps] = useState(String(exercise.reps));

  return (
    <View style={styles.editForm}>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Nombre del ejercicio"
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
      <View style={styles.row}>
        <TouchableOpacity style={styles.saveBtn} onPress={() => onSave(name, parseInt(sets) || 3, parseInt(reps) || 10)}>
          <Text style={styles.saveBtnText}>Guardar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel}>
          <Text style={styles.cancelBtnText}>Cancelar</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
export default function Routines({
  selectedRoutineId,
  onRoutineChange,
}: {
  selectedRoutineId: Id<'routines'> | null;
  onRoutineChange: (id: Id<'routines'>) => void;
}) {
  const [selectedDay, setSelectedDay] = useState(0);
  const [editingId, setEditingId] = useState<Id<'exercises'> | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSets, setNewSets] = useState('3');
  const [newReps, setNewReps] = useState('10');
  const [dayLabel, setDayLabel] = useState('');

  // For the badge name
  const routinesData = useQuery(api.routines.listAll);
  const activeRoutineName = routinesData?.find(r => r._id === selectedRoutineId)?.name ?? 'Sin rutina';

  const upsertDay = useMutation(api.routines.upsertDay);
  const addExercise = useMutation(api.routines.addExercise);
  const updateExercise = useMutation(api.routines.updateExercise);
  const deleteExercise = useMutation(api.routines.deleteExercise);
  const reorderExercises = useMutation(api.routines.reorderExercises);
  const moveExerciseToDayByIndex = useMutation(api.routines.moveExerciseToDayByIndex);

  const days = useQuery(
    api.routines.getDays,
    selectedRoutineId ? { routineId: selectedRoutineId } : 'skip',
  );

  const currentDay = days?.find((d) => d.dayOfWeek === selectedDay);

  const exercises = useQuery(
    api.routines.getExercises,
    currentDay ? { routineDayId: currentDay._id } : 'skip',
  );

  useEffect(() => {
    setDayLabel(currentDay?.label ?? DAYS_FULL[selectedDay]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDay?._id, selectedDay]);

  const ensureCurrentDay = async (): Promise<Id<'routineDays'>> => {
    if (currentDay) return currentDay._id;
    const id = await upsertDay({
      routineId: selectedRoutineId!,
      dayOfWeek: selectedDay,
      label: dayLabel || DAYS_FULL[selectedDay],
    });
    return id as Id<'routineDays'>;
  };

  const handleAddExercise = async () => {
    if (!selectedRoutineId || !newName.trim()) return;
    const dayId = await ensureCurrentDay();
    await addExercise({
      routineDayId: dayId,
      name: newName.trim(),
      sets: parseInt(newSets) || 3,
      reps: parseInt(newReps) || 10,
    });
    setNewName('');
  };

  const handleSaveDayLabel = () => {
    if (!selectedRoutineId) return;
    upsertDay({
      routineId: selectedRoutineId,
      dayOfWeek: selectedDay,
      label: dayLabel,
    });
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

  const handleMove = (ex: Exercise) => {
    if (!selectedRoutineId) return;
    const buttons = [
      ...DAYS_FULL.map((day, i) => ({
        text: day,
        onPress: () =>
          moveExerciseToDayByIndex({
            exerciseId: ex._id,
            routineId: selectedRoutineId,
            targetDayOfWeek: i,
          }),
      })),
      { text: 'Cancelar', style: 'cancel' as const },
    ];
    Alert.alert('Mover ejercicio', `"${ex.name}" → ¿A qué día?`, buttons);
  };

  const handleDelete = (ex: Exercise) => {
    Alert.alert('Eliminar', `¿Eliminar "${ex.name}"?`, [
      { text: 'Cancelar' },
      { text: 'Eliminar', style: 'destructive', onPress: () => deleteExercise({ exerciseId: ex._id }) },
    ]);
  };

  const handleSaveEdit = async (name: string, sets: number, reps: number) => {
    if (!editingId) return;
    await updateExercise({ exerciseId: editingId, name, sets, reps });
    setEditingId(null);
  };

  const editingExercise = exercises?.find((e) => e._id === editingId);

  return (
    <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text style={styles.title}>Rutinas</Text>
        <TouchableOpacity style={styles.routineBadge} onPress={() => setPickerVisible(true)}>
          <Text style={styles.routineBadgeText} numberOfLines={1}>{activeRoutineName}</Text>
          <Text style={styles.routineBadgeChevron}>▾</Text>
        </TouchableOpacity>
      </View>

      <RoutinePickerModal
        visible={pickerVisible}
        selectedId={selectedRoutineId}
        onSelect={onRoutineChange}
        onClose={() => setPickerVisible(false)}
      />

      <DayTabs selected={selectedDay} onChange={setSelectedDay} />

      {/* Day label */}
      <View style={[styles.row, styles.dayLabelRow]}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={dayLabel}
          onChangeText={setDayLabel}
          placeholder={DAYS_FULL[selectedDay]}
          onBlur={handleSaveDayLabel}
        />
      </View>

      {/* Edit form overlay */}
      {editingExercise && (
        <EditExerciseForm
          exercise={editingExercise}
          onSave={handleSaveEdit}
          onCancel={() => setEditingId(null)}
        />
      )}

      {/* Exercises – sortable drag list */}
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
              onDelete={() => handleDelete(exercise)}
              onMove={() => handleMove(exercise)}
            />
          )}
        />
      )}

      {(!exercises || exercises.length === 0) && (
        <Text style={styles.emptyText}>Sin ejercicios. Añade uno abajo.</Text>
      )}

      {/* Add exercise form */}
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
        <TouchableOpacity
          style={[styles.saveBtn, !newName.trim() && styles.saveBtnDisabled]}
          onPress={handleAddExercise}
          disabled={!newName.trim()}
        >
          <Text style={styles.saveBtnText}>Añadir ejercicio</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 10 },
  title: { fontSize: 24, fontWeight: 'bold' },
  routineBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF2FF', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 160, gap: 4 },
  routineBadgeText: { fontSize: 13, fontWeight: '600', color: '#4F46E5', flexShrink: 1 },
  routineBadgeChevron: { fontSize: 11, color: '#4F46E5' },
  tabs: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  tabText: { fontSize: 13, color: '#888' },
  tabTextActive: { color: '#4F46E5', fontWeight: '700' },
  tabUnderline: { height: 2, width: '80%', backgroundColor: '#4F46E5', marginTop: 4, borderRadius: 2 },
  dayLabelRow: { margin: 12 },
  exerciseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    marginHorizontal: 12,
    marginVertical: 2,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: '#eee',
    height: EXERCISE_HEIGHT - 4,
  },
  dragHandle: { padding: 8 },
  dragIcon: { fontSize: 18, color: '#bbb' },
  exInfo: { flex: 1, marginLeft: 4 },
  exName: { fontSize: 15, fontWeight: '600', color: '#1a1a1a' },
  exMeta: { fontSize: 12, color: '#888', marginTop: 2 },
  rowBtn: { padding: 8 },
  rowBtnText: { fontSize: 16 },
  editForm: {
    margin: 12,
    padding: 12,
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#4F46E5',
  },
  addForm: {
    margin: 12,
    marginTop: 16,
    padding: 12,
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ddd',
  },
  addTitle: { fontSize: 15, fontWeight: '600', marginBottom: 8, color: '#444' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    backgroundColor: '#fafafa',
  },
  numInput: { width: 56, textAlign: 'center' },
  label: { fontSize: 13, color: '#666' },
  saveBtn: {
    marginTop: 10,
    backgroundColor: '#4F46E5',
    borderRadius: 6,
    paddingVertical: 10,
    alignItems: 'center',
  },
  saveBtnDisabled: { opacity: 0.4 },
  saveBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  cancelBtn: { marginTop: 10, flex: 1, alignItems: 'center', paddingVertical: 10 },
  cancelBtnText: { color: '#888', fontSize: 14 },
  emptyText: { textAlign: 'center', color: '#aaa', marginTop: 24, marginBottom: 8, fontSize: 14 },
});
