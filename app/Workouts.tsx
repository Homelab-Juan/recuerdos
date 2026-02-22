import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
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
  withTiming,
} from 'react-native-reanimated';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { RoutinePickerModal } from './components/RoutinePickerModal';

const DAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function todayDayKey(): string {
  return new Date().toISOString().split('T')[0];
}

/** JS Date.getDay() returns 0=Sun; convert to 0=Mon */
function jsToMonday(jsDay: number): number {
  return (jsDay + 6) % 7;
}

// ─── Day tabs ─────────────────────────────────────────────────────────────────
function DayTabs({
  selected,
  todayIndex,
  onChange,
}: {
  selected: number;
  todayIndex: number;
  onChange: (d: number) => void;
}) {
  return (
    <View style={styles.tabs}>
      {DAYS_SHORT.map((d, i) => (
        <TouchableOpacity key={i} style={styles.tab} onPress={() => onChange(i)}>
          <Text
            style={[
              styles.tabText,
              i === todayIndex && styles.tabTextToday,
              i === selected && styles.tabTextActive,
            ]}
          >
            {d}
          </Text>
          {i === selected && <View style={styles.tabUnderline} />}
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ─── Set row ──────────────────────────────────────────────────────────────────
type Log = {
  exerciseId: Id<'exercises'>;
  setNumber: number;
  reps: number;
  weight: number;
};

function SetRow({
  setNumber,
  exerciseId,
  initialReps,
  initialWeight,
  onLog,
}: {
  setNumber: number;
  exerciseId: Id<'exercises'>;
  initialReps: string;
  initialWeight: string;
  onLog: (reps: number, weight: number) => void;
}) {
  const [reps, setReps] = useState(initialReps);
  const [weight, setWeight] = useState(initialWeight);
  const savedOpacity = useSharedValue(0);

  useEffect(() => { setReps(initialReps); }, [initialReps]);
  useEffect(() => { setWeight(initialWeight); }, [initialWeight]);

  const flashSaved = () => {
    savedOpacity.value = withTiming(1, { duration: 80 }, () => {
      savedOpacity.value = withTiming(0, { duration: 700 });
    });
  };

  const commit = () => {
    const r = parseInt(reps);
    const w = parseFloat(weight);
    if (!isNaN(r) && !isNaN(w)) {
      onLog(r, w);
      flashSaved();
    }
  };

  const savedStyle = useAnimatedStyle(() => ({ opacity: savedOpacity.value }));

  return (
    <View style={styles.setRow}>
      <Text style={styles.setNum}>{setNumber}</Text>
      <TextInput
        style={styles.setInput}
        value={reps}
        onChangeText={setReps}
        onBlur={commit}
        placeholder="—"
        keyboardType="number-pad"
        selectTextOnFocus
      />
      <TextInput
        style={styles.setInput}
        value={weight}
        onChangeText={setWeight}
        onBlur={commit}
        placeholder="—"
        keyboardType="decimal-pad"
        selectTextOnFocus
      />
      <Animated.Text style={[styles.savedLabel, savedStyle]}>✓</Animated.Text>
    </View>
  );
}

// ─── Exercise card ────────────────────────────────────────────────────────────
type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
};

function ExerciseCard({
  exercise,
  logs,
  dayKey,
  onLog,
}: {
  exercise: Exercise;
  logs: Log[];
  dayKey: string;
  onLog: (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number) => void;
}) {
  const [open, setOpen] = useState(true);
  const openProgress = useSharedValue(1);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    openProgress.value = withSpring(next ? 1 : 0, { damping: 18 });
  };

  const bodyStyle = useAnimatedStyle(() => ({
    opacity: openProgress.value,
    maxHeight: openProgress.value * (exercise.sets * 52 + 50),
    overflow: 'hidden',
  }));

  return (
    <View style={styles.card}>
      <TouchableOpacity style={styles.cardHeader} onPress={toggle} activeOpacity={0.7}>
        <Text style={styles.cardTitle}>{exercise.name}</Text>
        <Text style={styles.cardMeta}>{exercise.sets} × {exercise.reps}</Text>
        <Text style={styles.chevron}>{open ? '▲' : '▼'}</Text>
      </TouchableOpacity>
      <Animated.View style={bodyStyle}>
        <View style={styles.setHeader}>
          <Text style={styles.setHeaderNum}>#</Text>
          <Text style={styles.setHeaderLabel}>Reps</Text>
          <Text style={styles.setHeaderLabel}>Peso (kg)</Text>
          <View style={{ width: 20 }} />
        </View>
        {Array.from({ length: exercise.sets }, (_, i) => {
          const log = logs.find(
            (l) => l.exerciseId === exercise._id && l.setNumber === i + 1,
          );
          return (
            <SetRow
              key={i}
              setNumber={i + 1}
              exerciseId={exercise._id}
              initialReps={log ? String(log.reps) : ''}
              initialWeight={log ? String(log.weight) : ''}
              onLog={(r, w) => onLog(exercise._id, i + 1, r, w)}
            />
          );
        })}
      </Animated.View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
export default function Workouts({
  selectedRoutineId,
  onRoutineChange,
}: {
  selectedRoutineId: Id<'routines'> | null;
  onRoutineChange: (id: Id<'routines'>) => void;
}) {
  const todayIndex = jsToMonday(new Date().getDay());
  const [selectedDay, setSelectedDay] = useState(todayIndex);
  const [pickerVisible, setPickerVisible] = useState(false);
  const dayKey = todayDayKey();

  // Just for the badge name — Convex deduplicates the request with index.tsx's query
  const routinesData = useQuery(api.routines.listAll);
  const activeRoutineName = routinesData?.find(r => r._id === selectedRoutineId)?.name ?? 'Sin rutina';

  const days = useQuery(
    api.routines.getDays,
    selectedRoutineId ? { routineId: selectedRoutineId } : 'skip',
  );
  const currentDay = days?.find((d) => d.dayOfWeek === selectedDay);
  const exercises = useQuery(
    api.routines.getExercises,
    currentDay ? { routineDayId: currentDay._id } : 'skip',
  );
  const logs = useQuery(api.workoutLogs.getLogsForDay, { dayKey });
  const logSet = useMutation(api.workoutLogs.logSet);

  const handleLog = useCallback(
    (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number) => {
      logSet({ exerciseId, dayKey, setNumber, reps, weight });
    },
    [logSet, dayKey],
  );

  // days is undefined while loading when a routine is selected
  const loading = routinesData === undefined || (selectedRoutineId !== null && days === undefined);

  return (
    <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text style={styles.title}>Entrenamiento</Text>
        <TouchableOpacity style={styles.routineBadge} onPress={() => setPickerVisible(true)}>
          <Text style={styles.routineBadgeText} numberOfLines={1}>
            {activeRoutineName}
          </Text>
          <Text style={styles.routineBadgeChevron}>▾</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.dateLabel}>
        {new Date().toLocaleDateString('es-ES', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })}
      </Text>

      <RoutinePickerModal
        visible={pickerVisible}
        selectedId={selectedRoutineId}
        onSelect={onRoutineChange}
        onClose={() => setPickerVisible(false)}
      />

      <DayTabs selected={selectedDay} todayIndex={todayIndex} onChange={setSelectedDay} />

      {loading && <Text style={styles.hint}>Cargando…</Text>}

      {!loading && currentDay && (
        <View style={styles.dayHeader}>
          <Text style={styles.dayLabel}>{currentDay.label}</Text>
        </View>
      )}

      {!loading && !selectedRoutineId && (
        <Text style={styles.hint}>
          Sin rutinas.{'\n'}Pulsa el nombre de rutina arriba para crear una.
        </Text>
      )}

      {!loading && selectedRoutineId && !currentDay && (
        <Text style={styles.hint}>
          Sin entrenamientos para {DAYS_SHORT[selectedDay]}.{'\n'}Añade ejercicios en Rutinas.
        </Text>
      )}

      {exercises?.map((exercise) => (
        <ExerciseCard
          key={exercise._id}
          exercise={exercise}
          logs={(logs ?? []) as Log[]}
          dayKey={dayKey}
          onLog={handleLog}
        />
      ))}

      {exercises?.length === 0 && currentDay && (
        <Text style={styles.hint}>Sin ejercicios en {currentDay.label}.</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 2, gap: 10 },
  title: { fontSize: 24, fontWeight: 'bold' },
  routineBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF2FF', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 160, gap: 4 },
  routineBadgeText: { fontSize: 13, fontWeight: '600', color: '#4F46E5', flexShrink: 1 },
  routineBadgeChevron: { fontSize: 11, color: '#4F46E5' },
  dateLabel: {
    fontSize: 13,
    color: '#888',
    paddingHorizontal: 16,
    marginBottom: 8,
    textTransform: 'capitalize',
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#eee',
  },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  tabText: { fontSize: 13, color: '#888' },
  tabTextActive: { color: '#4F46E5', fontWeight: '700' },
  tabTextToday: { color: '#059669' },
  tabUnderline: {
    height: 2,
    width: '80%',
    backgroundColor: '#4F46E5',
    marginTop: 4,
    borderRadius: 2,
  },
  hint: {
    textAlign: 'center',
    color: '#aaa',
    marginTop: 32,
    lineHeight: 22,
    fontSize: 14,
    paddingHorizontal: 24,
  },
  dayHeader: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  dayLabel: { fontSize: 18, fontWeight: '700', color: '#1a1a1a', textTransform: 'capitalize' },
  card: {
    marginHorizontal: 12,
    marginVertical: 6,
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#eee',
    overflow: 'hidden',
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: '#1a1a1a' },
  cardMeta: { fontSize: 13, color: '#6B7280', marginRight: 8 },
  chevron: { fontSize: 11, color: '#aaa' },
  setHeader: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderColor: '#f0f0f0',
  },
  setHeaderNum: { width: 28, fontSize: 11, color: '#aaa', fontWeight: '600' },
  setHeaderLabel: { flex: 1, fontSize: 11, color: '#aaa', fontWeight: '600', textAlign: 'center' },
  setRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderColor: '#fafafa',
  },
  setNum: { width: 28, fontSize: 14, color: '#6B7280', fontWeight: '600' },
  setInput: {
    flex: 1,
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 15,
    textAlign: 'center',
    backgroundColor: '#fafafa',
  },
  savedLabel: { width: 20, textAlign: 'center', color: '#059669', fontWeight: 'bold' },
});

