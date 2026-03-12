import { useMutation, useQuery } from 'convex/react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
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
  withTiming,
} from 'react-native-reanimated';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { DayPlannerModal } from './components/DayPlannerModal';
import { useKeyboardAction } from './components/KeyboardToolbar';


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

type Log = {
  exerciseId: Id<'exercises'>;
  setNumber: number;
  reps: number;
  weight: number;
  side?: 'left' | 'right';
};

function SetRow({
  setNumber,
  exerciseId,
  initialReps,
  initialWeight,
  onLog,
  sideLabel,
  prevReps,
  prevWeight,
}: {
  setNumber: number | null;  // null = continuation row (right side)
  exerciseId: Id<'exercises'>;
  initialReps: string;
  initialWeight: string;
  onLog: (reps: number, weight: number) => Promise<unknown>;
  sideLabel?: string;        // 'Izq' | 'Der' when per-leg tracking is on
  prevReps?: string;
  prevWeight?: string;
}) {
  const [reps, setReps] = useState(initialReps);
  const [weight, setWeight] = useState(initialWeight);
  const repsFocused = useRef(false);
  const weightFocused = useRef(false);
  const savedOpacity = useSharedValue(0);
  const errorOpacity = useSharedValue(0);

  // Resync from authoritative server data when neither input is actively focused.
  useEffect(() => {
    if (!repsFocused.current) setReps(initialReps);
  }, [initialReps]);

  useEffect(() => {
    if (!weightFocused.current) setWeight(initialWeight);
  }, [initialWeight]);

  const flashSaved = () => {
    savedOpacity.value = withTiming(1, { duration: 80 }, () => {
      savedOpacity.value = withTiming(0, { duration: 700 });
    });
  };

  const flashError = () => {
    errorOpacity.value = withTiming(1, { duration: 80 }, () => {
      errorOpacity.value = withTiming(0, { duration: 1500 });
    });
  };

  const commit = async () => {
    const r = parseInt(reps);
    const w = parseFloat(weight);
    if (!isNaN(r) && !isNaN(w)) {
      try {
        await onLog(r, w);
        flashSaved();
      } catch {
        flashError();
      }
    }
  };

  const savedStyle = useAnimatedStyle(() => ({ opacity: savedOpacity.value }));
  const errorStyle = useAnimatedStyle(() => ({ opacity: errorOpacity.value }));

  return (
    <View style={styles.setRow}>
      <Text style={styles.setNum}>
        {setNumber !== null ? setNumber : ' '}
      </Text>
      {sideLabel !== undefined && (
        <Text style={styles.setSideLabel}>{sideLabel}</Text>
      )}
      <Text style={styles.prevValue}>{prevReps ?? '—'}</Text>
      <TextInput
        style={styles.setInput}
        value={reps}
        onChangeText={setReps}
        onFocus={() => { repsFocused.current = true; }}
        onBlur={() => { repsFocused.current = false; commit(); }}
        onSubmitEditing={Keyboard.dismiss}
        placeholder="—"
        keyboardType="number-pad"
        selectTextOnFocus
      />
      <Text style={styles.prevValue}>{prevWeight ?? '—'}</Text>
      <TextInput
        style={styles.setInput}
        value={weight}
        onChangeText={setWeight}
        onFocus={() => { weightFocused.current = true; }}
        onBlur={() => { weightFocused.current = false; commit(); }}
        onSubmitEditing={Keyboard.dismiss}
        placeholder="—"
        keyboardType="decimal-pad"
        selectTextOnFocus
      />
      <View style={styles.saveIndicator}>
        <Animated.Text style={[styles.savedLabel, savedStyle]}>✓</Animated.Text>
        <Animated.Text style={[styles.errorLabel, errorStyle]}>✗</Animated.Text>
      </View>
    </View>
  );
}

// ─── Exercise card ────────────────────────────────────────────────────────────

type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  trackSides?: boolean;
  notes?: string;
};

function ExerciseCard({
  exercise,
  logs,
  dayKey,
  onLog,
  todayNote,
  previousNote,
  onSaveNote,
  previousLogs,
}: {
  exercise: Exercise;
  logs: Log[];
  dayKey: string;
  onLog: (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => Promise<unknown>;
  todayNote?: string;
  previousNote?: string;
  onSaveNote: (notes: string) => Promise<unknown>;
  previousLogs?: Log[];
}) {
  const [open, setOpen] = useState(true);
  const openProgress = useSharedValue(1);
  const [noteText, setNoteText] = useState(todayNote ?? '');
  const [noteSaveError, setNoteSaveError] = useState(false);

  // Keep local note text in sync when the subscription delivers initial data
  const prevTodayNote = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (todayNote !== prevTodayNote.current) {
      prevTodayNote.current = todayNote;
      setNoteText(todayNote ?? '');
    }
  }, [todayNote]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    openProgress.value = withTiming(next ? 1 : 0, { duration: 250 });
  };

  // Each set renders 1 row normally, 2 rows when trackSides is on.
  // Add 44px header + 36px template-notes row (when present).
  // Notes editor is always shown: ~72px. Previous-note hint: ~44px.
  const rowCount = exercise.trackSides ? exercise.sets * 2 : exercise.sets;
  const expandedHeight =
    rowCount * 52 + 44 + (exercise.notes ? 36 : 0) + (previousNote ? 44 : 0) + 72;

  const bodyStyle = useAnimatedStyle(() => ({
    opacity: openProgress.value,
    maxHeight: openProgress.value * expandedHeight,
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
          {exercise.trackSides && <View style={{ width: 28 }} />}
          <Text style={styles.setHeaderPrev}>Ult.</Text>
          <Text style={styles.setHeaderLabel}>Reps</Text>
          <Text style={styles.setHeaderPrev}>Ult.</Text>
          <Text style={styles.setHeaderLabel}>Peso (kg)</Text>
          <View style={{ width: 20 }} />
        </View>
        {Array.from({ length: exercise.sets }, (_, i) => {
          if (exercise.trackSides) {
            const logL = logs.find(
              (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && l.side === 'left',
            );
            const logR = logs.find(
              (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && l.side === 'right',
            );
            const prevLogL = previousLogs?.find(
              (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && l.side === 'left',
            );
            const prevLogR = previousLogs?.find(
              (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && l.side === 'right',
            );
            return (
              <React.Fragment key={`${dayKey}-${i}`}>
                <SetRow setNumber={i + 1} exerciseId={exercise._id}
                  sideLabel="Izq"
                  initialReps={logL ? String(logL.reps) : ''}
                  initialWeight={logL ? String(logL.weight) : ''}
                  prevReps={prevLogL ? String(prevLogL.reps) : undefined}
                  prevWeight={prevLogL ? String(prevLogL.weight) : undefined}
                  onLog={(r, w) => onLog(exercise._id, i + 1, r, w, 'left')} />
                <SetRow setNumber={null} exerciseId={exercise._id}
                  sideLabel="Der"
                  initialReps={logR ? String(logR.reps) : ''}
                  initialWeight={logR ? String(logR.weight) : ''}
                  prevReps={prevLogR ? String(prevLogR.reps) : undefined}
                  prevWeight={prevLogR ? String(prevLogR.weight) : undefined}
                  onLog={(r, w) => onLog(exercise._id, i + 1, r, w, 'right')} />
              </React.Fragment>
            );
          }
          const log = logs.find(
            (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && !l.side,
          );
          const prevLog = previousLogs?.find(
            (l) => l.exerciseId === exercise._id && l.setNumber === i + 1 && !l.side,
          );
          return (
            <SetRow key={`${dayKey}-${i}`} setNumber={i + 1} exerciseId={exercise._id}
              initialReps={log ? String(log.reps) : ''}
              initialWeight={log ? String(log.weight) : ''}
              prevReps={prevLog ? String(prevLog.reps) : undefined}
              prevWeight={prevLog ? String(prevLog.weight) : undefined}
              onLog={(r, w) => onLog(exercise._id, i + 1, r, w)} />
          );
        })}
        {exercise.notes ? (
          <View style={styles.exerciseNotesRow}>
            <Text style={styles.exerciseNotesText}>{exercise.notes}</Text>
          </View>
        ) : null}

        {/* ── Session notes ─────────────────────────────────────────────── */}
        <View style={styles.sessionNotesSection}>
          {previousNote ? (
            <View style={styles.previousNoteRow}>
              <Text style={styles.previousNoteLabel}>Última vez: </Text>
              <Text style={styles.previousNoteText} numberOfLines={2}>{previousNote}</Text>
            </View>
          ) : null}
          <TextInput
            style={styles.sessionNotesInput}
            value={noteText}
            onChangeText={(t) => { setNoteText(t); setNoteSaveError(false); }}
            onBlur={async () => {
              try { await onSaveNote(noteText); }
              catch { setNoteSaveError(true); }
            }}
            placeholder="Notas de hoy…"
            placeholderTextColor="#bbb"
            multiline
            returnKeyType="done"
            blurOnSubmit
          />
          {noteSaveError && (
            <Text style={styles.noteSaveErrorText}>Error al guardar. Inténtalo de nuevo.</Text>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

// ─── Day cache ───────────────────────────────────────────────────────────────
//
// Keyed by "YYYY-MM-DD".  Populated once all three live queries for a day
// resolve; served immediately on subsequent visits (no loading flash).
//
// Offline readiness note:
//   Replace the Map with AsyncStorage/MMKV reads+writes inside the same
//   useEffect to get persistence across sessions.  Pending mutations can be
//   queued here too (e.g. { type: 'logSet', payload } array per day) and
//   replayed on reconnect — the shape below is intentionally kept flat to
//   make that migration straightforward.

type NoteDoc = { exerciseId: Id<'exercises'>; notes: string };

type CachedDay = {
  dayContext: { routine: { _id: Id<'routines'>; name: string } } | null;
  exercises: Exercise[];
  logs: Log[];
  exerciseNotes: NoteDoc[];
  previousNotes: NoteDoc[];
  previousLogs: Log[];
};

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

  // While this tab is mounted, label the toolbar button 'Guardar' so it
  // clearly signals that dismissing the keyboard commits the active input.
  // (TextInput.onBlur → commit() fires automatically on keyboard hide.)
  useKeyboardAction('Guardar', () => Keyboard.dismiss());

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

  // Notes: per-day batch + previous-session hints.
  const exerciseNotes = useQuery(api.workoutLogs.getNotesForDay, { dayKey: selectedDayKey });
  const exerciseIds = exercises?.map((e) => e._id);

  // Previous session logs: shows last-time values alongside today's inputs.
  const previousLogs = useQuery(
    api.workoutLogs.getPreviousLogsForExercises,
    exerciseIds && exerciseIds.length > 0
      ? { exerciseIds, beforeDayKey: selectedDayKey }
      : 'skip',
  );

  const previousNotes = useQuery(
    api.workoutLogs.getPreviousNotesForExercises,
    exerciseIds && exerciseIds.length > 0
      ? { exerciseIds, beforeDayKey: selectedDayKey }
      : 'skip',
  );
  const upsertNote = useMutation(api.workoutLogs.upsertExerciseNote);

  const handleLog = useCallback(
    (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => {
      return logSet({ exerciseId, dayKey: selectedDayKey, setNumber, reps, weight, ...(side ? { side } : {}) });
    },
    [logSet, selectedDayKey],
  );

  const handleSaveNote = useCallback(
    (exerciseId: Id<'exercises'>, notes: string) => {
      return upsertNote({ exerciseId, dayKey: selectedDayKey, notes });
    },
    [upsertNote, selectedDayKey],
  );

  // ── Local day cache ────────────────────────────────────────────────────────
  // Persists fetched data across day switches so we never show a blank screen
  // for a day the user already visited.  Swap `useRef<Map>` for an async
  // storage read/write here when adding full offline persistence.
  const dayCache = useRef<Map<string, CachedDay>>(new Map());

  // exercises query is skipped (returns undefined) when there is no routine;
  // treat it as ready in that case.
  const exercisesReady = !routineId || exercises !== undefined;

  useEffect(() => {
    if (dayContext !== undefined && logs !== undefined && exercisesReady && exerciseNotes !== undefined) {
      dayCache.current.set(selectedDayKey, {
        dayContext: dayContext as CachedDay['dayContext'],
        exercises: (exercises ?? []) as Exercise[],
        logs: (logs ?? []) as Log[],
        exerciseNotes: (exerciseNotes ?? []) as NoteDoc[],
        previousNotes: (previousNotes ?? []) as NoteDoc[],
        previousLogs: (previousLogs ?? []) as Log[],
      });
    }
  }, [selectedDayKey, dayContext, exercises, logs, exercisesReady, exerciseNotes, previousNotes, previousLogs]);

  const cached = dayCache.current.get(selectedDayKey);

  // Prefer live data; fall back to cache while the new day's data is in-flight.
  const displayContext = dayContext !== undefined ? (dayContext as CachedDay['dayContext']) : cached?.dayContext;
  const displayExercises = exercises !== undefined ? (exercises as Exercise[]) : cached?.exercises;
  const displayLogs = logs !== undefined ? (logs as Log[]) : cached?.logs;
  const displayNotes = exerciseNotes !== undefined ? (exerciseNotes as NoteDoc[]) : (cached?.exerciseNotes ?? []);
  const displayPreviousNotes = previousNotes !== undefined ? (previousNotes as NoteDoc[]) : (cached?.previousNotes ?? []);
  const displayPreviousLogs = previousLogs !== undefined ? (previousLogs as Log[]) : (cached?.previousLogs ?? []);

  const isLoading = displayContext === undefined;         // no data at all yet

  const selectedDate = new Date(selectedDayKey + 'T12:00:00');

  const goToToday = () => {
    setWeekOffset(0);
    setSelectedDayKey(TODAY_KEY);
  };

  const isOnToday = selectedDayKey === TODAY_KEY;

  return (
    <KeyboardAwareScrollView
      style={styles.container}
      keyboardShouldPersistTaps="handled"
      bottomOffset={35 + 44}
    >
      <View style={styles.titleRow}>
        <TouchableOpacity onPress={goToToday} activeOpacity={isOnToday ? 1 : 0.6}>
          <Text style={styles.title}>Entrenamiento</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.routineBadge} onPress={() => setPlannerVisible(true)}>
          <Text style={styles.routineBadgeText} numberOfLines={1}>
            {displayContext === undefined ? '…' : displayContext === null ? 'Descanso' : displayContext.routine.name}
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



      {isLoading && <Text style={styles.hint}>Cargando…</Text>}

      {!isLoading && displayContext === null && (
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

      {!isLoading && displayContext && (
        <View style={styles.dayHeader}>
          <Text style={styles.dayLabel}>{displayContext.routine.name}</Text>
        </View>
      )}

      {displayExercises && displayLogs && displayExercises.map((exercise) => (
        <ExerciseCard
          key={exercise._id}
          exercise={exercise}
          logs={displayLogs}
          dayKey={selectedDayKey}
          onLog={handleLog}
          todayNote={displayNotes.find((n) => n.exerciseId === exercise._id)?.notes}
          previousNote={displayPreviousNotes.find((n) => n.exerciseId === exercise._id)?.notes}
          onSaveNote={(notes) => handleSaveNote(exercise._id, notes)}
          previousLogs={displayPreviousLogs}
        />
      ))}

      {displayExercises?.length === 0 && displayContext && (
        <Text style={styles.hint}>
          La rutina &quot;{displayContext.routine.name}&quot; no tiene ejercicios.{'\n'}
          Añádelos en la pestaña Rutinas.
        </Text>
      )}
    </KeyboardAwareScrollView>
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
  setHeaderPrev: { width: 34, fontSize: 11, color: '#D1D5DB', fontWeight: '500', textAlign: 'center' },
  setRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 6, borderBottomWidth: 1, borderColor: '#fafafa' },
  setNum: { width: 28, fontSize: 14, color: '#6B7280', fontWeight: '600' },
  setInput: { flex: 1, marginHorizontal: 4, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, fontSize: 15, textAlign: 'center', backgroundColor: '#fafafa' },
  setSideLabel: { width: 28, fontSize: 11, color: '#6B7280', fontWeight: '600', textAlign: 'center' },
  prevValue: { width: 34, fontSize: 12, color: '#C4C9D4', textAlign: 'center' },
  savedLabel: { position: 'absolute', textAlign: 'center', color: '#059669', fontWeight: 'bold' },
  errorLabel: { position: 'absolute', textAlign: 'center', color: '#EF4444', fontWeight: 'bold' },
  saveIndicator: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  exerciseNotesRow: { paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: 1, borderColor: '#f0f0f0' },
  exerciseNotesText: { fontSize: 12, color: '#6B7280', fontStyle: 'italic', lineHeight: 17 },
  sessionNotesSection: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 10, borderTopWidth: 1, borderColor: '#f0f0f0' },
  previousNoteRow: { flexDirection: 'row', marginBottom: 6 },
  previousNoteLabel: { fontSize: 11, color: '#9CA3AF', fontWeight: '600' },
  previousNoteText: { flex: 1, fontSize: 11, color: '#9CA3AF', fontStyle: 'italic', lineHeight: 16 },
  sessionNotesInput: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13, color: '#374151', backgroundColor: '#fafafa', minHeight: 40, textAlignVertical: 'top' },
  noteSaveErrorText: { fontSize: 11, color: '#EF4444', marginTop: 4 },
});
