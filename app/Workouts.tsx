import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useState } from 'react';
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
import { DayPlannerModal } from './components/DayPlannerModal';

// ─── Date utilities ───────────────────────────────────────────────────────────

function pad(n: number) { return String(n).padStart(2, '0'); }

function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function jsToMonday(jsDay: number): number { return (jsDay + 6) % 7; }

/**
 * Returns the 7 calendar dates (Mon→Sun) for a given week.
 * weekOffset=0 → current week, -1 → last week, etc.
 */
function getWeekDays(weekOffset: number): Date[] {
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - jsToMonday(today.getDay()) + weekOffset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

const DAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const TODAY_KEY = toDayKey(new Date());

// ─── Week nav + day tabs ──────────────────────────────────────────────────────

function WeekNav({
  weekOffset,
  days,
  selectedKey,
  onPrev,
  onNext,
  onSelectDay,
}: {
  weekOffset: number;
  days: Date[];
  selectedKey: string;
  onPrev: () => void;
  onNext: () => void;
  onSelectDay: (key: string) => void;
}) {
  const monday = days[0];
  const sunday = days[6];
  const fmt = (d: Date) =>
    d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });

  return (
    <View>
      <View style={styles.weekHeader}>
        <TouchableOpacity style={styles.weekArrow} onPress={onPrev}>
          <Text style={styles.weekArrowText}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.weekRange}>{fmt(monday)} – {fmt(sunday)}</Text>
        <TouchableOpacity
          style={[styles.weekArrow, weekOffset >= 0 && styles.weekArrowDisabled]}
          onPress={onNext}
          disabled={weekOffset >= 0}
        >
          <Text style={styles.weekArrowText}>›</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.tabs}>
        {DAYS_SHORT.map((label, i) => {
          const key = toDayKey(days[i]);
          const isToday = key === TODAY_KEY;
          const isSelected = key === selectedKey;
          return (
            <TouchableOpacity key={i} style={styles.tab} onPress={() => onSelectDay(key)}>
              <Text style={[styles.tabText, isToday && styles.tabTextToday, isSelected && styles.tabTextActive]}>
                {label}
              </Text>
              <Text style={[styles.tabDate, isSelected && styles.tabDateActive]}>
                {days[i].getDate()}
              </Text>
              {isSelected && <View style={styles.tabUnderline} />}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ─── Set row ──────────────────────────────────────────────────────────────────

type Log = { exerciseId: Id<'exercises'>; setNumber: number; reps: number; weight: number };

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

  const flashSaved = () => {
    savedOpacity.value = withTiming(1, { duration: 80 }, () => {
      savedOpacity.value = withTiming(0, { duration: 700 });
    });
  };

  const commit = () => {
    const r = parseInt(reps);
    const w = parseFloat(weight);
    if (!isNaN(r) && !isNaN(w)) { onLog(r, w); flashSaved(); }
  };

  const savedStyle = useAnimatedStyle(() => ({ opacity: savedOpacity.value }));

  return (
    <View style={styles.setRow}>
      <Text style={styles.setNum}>{setNumber}</Text>
      <TextInput style={styles.setInput} value={reps} onChangeText={setReps}
        onBlur={commit} placeholder="—" keyboardType="number-pad" selectTextOnFocus />
      <TextInput style={styles.setInput} value={weight} onChangeText={setWeight}
        onBlur={commit} placeholder="—" keyboardType="decimal-pad" selectTextOnFocus />
      <Animated.Text style={[styles.savedLabel, savedStyle]}>✓</Animated.Text>
    </View>
  );
}

// ─── Exercise card ────────────────────────────────────────────────────────────

type Exercise = { _id: Id<'exercises'>; name: string; sets: number; reps: number };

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
          const log = logs.find((l) => l.exerciseId === exercise._id && l.setNumber === i + 1);
          return (
            <SetRow key={`${dayKey}-${i}`} setNumber={i + 1} exerciseId={exercise._id}
              initialReps={log ? String(log.reps) : ''}
              initialWeight={log ? String(log.weight) : ''}
              onLog={(r, w) => onLog(exercise._id, i + 1, r, w)} />
          );
        })}
      </Animated.View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
//
// Active subscriptions (scoped tightly, reused across day navigation):
//   1. calendar.getTodayContext({ dayKey })   — 2 server reads, 1 sub
//   2. routines.getExercises({ routineId })   — 1 server read, 1 sub (skip if no assignment)
//   3. workoutLogs.getLogsForDay({ dayKey })  — 1 server read, 1 sub
//   4. routines.listAll                       — 1 sub, ONLY while plannerVisible=true
//
// Changing selectedDayKey swaps args on subs 1–3.  Convex releases the old
// subscription and opens the new one atomically — no refetch storm.

export default function Workouts() {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState(TODAY_KEY);
  const [plannerVisible, setPlannerVisible] = useState(false);

  const weekDays = getWeekDays(weekOffset);

  // getTodayContext: assignment + routine in ONE server-side query (2 reads).
  const dayContext = useQuery(api.calendar.getTodayContext, { dayKey: selectedDayKey });
  const routineId: Id<'routines'> | undefined = dayContext?.routine._id;

  // Exercises: only subscribes when a routine is assigned.
  const exercises = useQuery(
    api.routines.getExercises,
    routineId ? { routineId } : 'skip',
  ) as Exercise[] | undefined;

  // Logs: single batch query for all sets on this day, distributed client-side.
  const logs = useQuery(api.workoutLogs.getLogsForDay, { dayKey: selectedDayKey });
  const logSet = useMutation(api.workoutLogs.logSet);

  const handleLog = useCallback(
    (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number) => {
      logSet({ exerciseId, dayKey: selectedDayKey, setNumber, reps, weight });
    },
    [logSet, selectedDayKey],
  );

  const loading = dayContext === undefined;
  const selectedDate = new Date(selectedDayKey + 'T12:00:00');

  return (
    <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text style={styles.title}>Entrenamiento</Text>
        <TouchableOpacity style={styles.routineBadge} onPress={() => setPlannerVisible(true)}>
          <Text style={styles.routineBadgeText} numberOfLines={1}>
            {dayContext === undefined ? '…' : dayContext === null ? 'Descanso' : dayContext.routine.name}
          </Text>
          <Text style={styles.routineBadgeChevron}>▾</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.dateLabel}>
        {selectedDate.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}
      </Text>

      <WeekNav
        weekOffset={weekOffset}
        days={weekDays}
        selectedKey={selectedDayKey}
        onPrev={() => setWeekOffset((w) => w - 1)}
        onNext={() => setWeekOffset((w) => Math.min(w + 1, 0))}
        onSelectDay={setSelectedDayKey}
      />

      <DayPlannerModal
        visible={plannerVisible}
        dayKey={selectedDayKey}
        currentRoutineId={routineId ?? null}
        onClose={() => setPlannerVisible(false)}
      />

      {loading && <Text style={styles.hint}>Cargando…</Text>}

      {!loading && dayContext === null && (
        <View style={styles.noRoutineBox}>
          <Text style={styles.noRoutineTitle}>Día sin rutina asignada</Text>
          <Text style={styles.noRoutineSubtitle}>
            Pulsa el badge superior para asignar una rutina a este día.
          </Text>
          <TouchableOpacity style={styles.assignBtn} onPress={() => setPlannerVisible(true)}>
            <Text style={styles.assignBtnText}>Asignar rutina</Text>
          </TouchableOpacity>
        </View>
      )}

      {!loading && dayContext && (
        <View style={styles.dayHeader}>
          <Text style={styles.dayLabel}>{dayContext.routine.name}</Text>
        </View>
      )}

      {exercises && logs !== undefined && exercises.map((exercise) => (
        <ExerciseCard key={exercise._id} exercise={exercise}
          logs={logs as Log[]} dayKey={selectedDayKey} onLog={handleLog} />
      ))}

      {exercises?.length === 0 && dayContext && (
        <Text style={styles.hint}>
          La rutina "{dayContext.routine.name}" no tiene ejercicios.{'\n'}
          Añádelos en la pestaña Rutinas.
        </Text>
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
  dateLabel: { fontSize: 13, color: '#888', paddingHorizontal: 16, marginBottom: 8, textTransform: 'capitalize' },
  weekHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 6, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#f0f0f0' },
  weekArrow: { padding: 8 },
  weekArrowDisabled: { opacity: 0.3 },
  weekArrowText: { fontSize: 22, color: '#4F46E5', lineHeight: 26 },
  weekRange: { fontSize: 13, fontWeight: '600', color: '#555' },
  tabs: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  tabText: { fontSize: 11, color: '#888', fontWeight: '500' },
  tabTextToday: { color: '#059669' },
  tabTextActive: { color: '#4F46E5', fontWeight: '700' },
  tabDate: { fontSize: 14, color: '#555', marginTop: 2 },
  tabDateActive: { color: '#4F46E5', fontWeight: '700' },
  tabUnderline: { height: 2, width: '80%', backgroundColor: '#4F46E5', marginTop: 4, borderRadius: 2 },
  hint: { textAlign: 'center', color: '#aaa', marginTop: 32, lineHeight: 22, fontSize: 14, paddingHorizontal: 24 },
  noRoutineBox: { margin: 16, padding: 20, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#eee', alignItems: 'center', gap: 8 },
  noRoutineTitle: { fontSize: 16, fontWeight: '700', color: '#1a1a1a' },
  noRoutineSubtitle: { fontSize: 13, color: '#888', textAlign: 'center', lineHeight: 18 },
  assignBtn: { marginTop: 8, backgroundColor: '#4F46E5', borderRadius: 8, paddingHorizontal: 20, paddingVertical: 10 },
  assignBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  dayHeader: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  dayLabel: { fontSize: 18, fontWeight: '700', color: '#1a1a1a', textTransform: 'capitalize' },
  card: { marginHorizontal: 12, marginVertical: 6, backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: '#eee', overflow: 'hidden' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: '#1a1a1a' },
  cardMeta: { fontSize: 13, color: '#6B7280', marginRight: 8 },
  chevron: { fontSize: 11, color: '#aaa' },
  setHeader: { flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 6, borderBottomWidth: 1, borderColor: '#f0f0f0' },
  setHeaderNum: { width: 28, fontSize: 11, color: '#aaa', fontWeight: '600' },
  setHeaderLabel: { flex: 1, fontSize: 11, color: '#aaa', fontWeight: '600', textAlign: 'center' },
  setRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 6, borderBottomWidth: 1, borderColor: '#fafafa' },
  setNum: { width: 28, fontSize: 14, color: '#6B7280', fontWeight: '600' },
  setInput: { flex: 1, marginHorizontal: 4, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, fontSize: 15, textAlign: 'center', backgroundColor: '#fafafa' },
  savedLabel: { width: 20, textAlign: 'center', color: '#059669', fontWeight: 'bold' },
});
