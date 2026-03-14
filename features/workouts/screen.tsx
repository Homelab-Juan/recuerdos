import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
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
import { DayPlannerModal } from '@/components/ui/DayPlannerModal';
import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import type { Id } from '@/lib/convex/queries';
import { t } from '@/src/i18n';
import { formatDayKeyLong, getWeekDays, toDayKey } from '@/utils/dateUtils';
import { TODAY_KEY, useWorkoutDay } from '@/features/workouts/hooks/useWorkoutDay';
import type { Exercise, Log } from '@/features/workouts/types/workout.types';


const DAYS_SHORT = [
  t('workouts.days_short.mon'),
  t('workouts.days_short.tue'),
  t('workouts.days_short.wed'),
  t('workouts.days_short.thu'),
  t('workouts.days_short.fri'),
  t('workouts.days_short.sat'),
  t('workouts.days_short.sun'),
];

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
function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, '.'));
}

// ─── Set row ──────────────────────────────────────────────────────────────────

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
  const [saving, setSaving] = useState(false);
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
    const w = parseLocalizedDecimal(weight);
    if (!isNaN(r) && !isNaN(w)) {
      setSaving(true);
      try {
        await onLog(r, w);
        flashSaved();
      } catch {
        flashError();
      } finally {
        setSaving(false);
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
        {saving ? (
          <ActivityIndicator size="small" color="#999" />
        ) : (
          <>
            <Animated.Text style={[styles.savedLabel, savedStyle]}>✓</Animated.Text>
            <Animated.Text style={[styles.errorLabel, errorStyle]}>✗</Animated.Text>
          </>
        )}
      </View>
    </View>
  );
}

// ─── Exercise card ────────────────────────────────────────────────────────────

// ExerciseCard is memoized so re-renders triggered by changes in the surrounding
// shell (weekOffset, plannerVisible, etc.) do not cascade into every card.
const ExerciseCard = React.memo(function ExerciseCard({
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
  const [noteSaving, setNoteSaving] = useState(false);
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
          <Text style={styles.setHeaderPrev}>{t('workouts.previous_short')}</Text>
          <Text style={styles.setHeaderLabel}>{t('workouts.reps')}</Text>
          <Text style={styles.setHeaderPrev}>{t('workouts.previous_short')}</Text>
          <Text style={styles.setHeaderLabel}>{t('workouts.weight_kg')}</Text>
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
                  sideLabel={t('workouts.left_short')}
                  initialReps={logL ? String(logL.reps) : ''}
                  initialWeight={logL ? String(logL.weight) : ''}
                  prevReps={prevLogL ? String(prevLogL.reps) : undefined}
                  prevWeight={prevLogL ? String(prevLogL.weight) : undefined}
                  onLog={(r, w) => onLog(exercise._id, i + 1, r, w, 'left')} />
                <SetRow setNumber={null} exerciseId={exercise._id}
                  sideLabel={t('workouts.right_short')}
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
              <Text style={styles.previousNoteLabel}>{t('workouts.last_time')} </Text>
              <Text style={styles.previousNoteText} numberOfLines={2}>{previousNote}</Text>
            </View>
          ) : null}
          <TextInput
            style={styles.sessionNotesInput}
            value={noteText}
            onChangeText={(t) => { setNoteText(t); setNoteSaveError(false); }}
            onBlur={async () => {
              setNoteSaving(true);
              setNoteSaveError(false);
              try { await onSaveNote(noteText); }
              catch { setNoteSaveError(true); }
              finally { setNoteSaving(false); }
            }}
            placeholder={t('workouts.notes_today_placeholder')}
            placeholderTextColor="#bbb"
            multiline
            returnKeyType="done"
            blurOnSubmit
          />
          {noteSaving && (
            <Text style={styles.noteSavingText}>{t('workouts.saving')}</Text>
          )}
          {noteSaveError && (
            <Text style={styles.noteSaveErrorText}>{t('workouts.save_error')}</Text>
          )}
        </View>
      </Animated.View>
    </View>
  );
});

// ─── Day cache ───────────────────────────────────────────────────────────────
//
// Keyed by "YYYY-MM-DD".  Populated once all three live queries for a day
// resolve; served immediately on subsequent visits (no loading flash).
//
// ─── Main screen ──────────────────────────────────────────────────────────────

export function WorkoutsScreen() {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState(TODAY_KEY);
  const [plannerVisible, setPlannerVisible] = useState(false);

  // All server subscriptions, mutations, cache management, and derived state.
  const {
    isLoading,
    displayContext,
    displayExercises,
    displayLogs,
    displayNotes,
    displayPreviousNotes,
    displayPreviousLogs,
    routineId,
    plannerLoading,
    plannerRoutines,
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    resetDayOpenProbe,
  } = useWorkoutDay(selectedDayKey, plannerVisible);

  // While this tab is mounted, label the toolbar button 'Guardar' so it
  // clearly signals that dismissing the keyboard commits the active input.
  // (TextInput.onBlur → commit() fires automatically on keyboard hide.)
  useKeyboardAction(t('common.save'), () => Keyboard.dismiss());

  const weekDays = getWeekDays(weekOffset);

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
          <Text style={styles.title}>{t('workouts.title')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.routineBadge} onPress={() => setPlannerVisible(true)}>
          <Text style={styles.routineBadgeText} numberOfLines={1}>
            {displayContext === undefined ? '…' : displayContext === null ? t('workouts.rest_day') : displayContext.routine.name}
          </Text>
          <Text style={styles.routineBadgeChevron}>▾</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.dateLabel}>
        {formatDayKeyLong(selectedDayKey)}
      </Text>

      <WeekNav
        weekOffset={weekOffset}
        days={weekDays}
        selectedKey={selectedDayKey}
        onPrev={() => setWeekOffset((w) => w - 1)}
        onNext={() => setWeekOffset((w) => Math.min(w + 1, 0))}
        onSelectDay={(key) => {
          resetDayOpenProbe();
          setSelectedDayKey(key);
        }}
      />

      <DayPlannerModal
        visible={plannerVisible}
        dayKey={selectedDayKey}
        currentRoutineId={routineId ?? null}
        loading={plannerLoading}
        routines={plannerRoutines}
        onSelectRoutine={handleAssignRoutine}
        onSelectRestDay={handleUnassignDay}
        onClose={() => setPlannerVisible(false)}
      />




      {isLoading && <Text style={styles.hint}>{t('workouts.loading_day')}</Text>}

      {!isLoading && displayContext === null && (
        <View style={styles.noRoutineBox}>
          <Text style={styles.noRoutineTitle}>{t('workouts.day_without_routine')}</Text>
          <Text style={styles.noRoutineSubtitle}>
            {t('workouts.day_without_routine_subtitle')}
          </Text>
          <TouchableOpacity style={styles.assignBtn} onPress={() => setPlannerVisible(true)}>
            <Text style={styles.assignBtnText}>{t('workouts.assign_routine')}</Text>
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
          {t('workouts.no_exercises_in_routine').replace('{name}', displayContext.routine.name)}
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
  noteSavingText: { fontSize: 11, color: '#9ca3af', marginTop: 4 },
  noteSaveErrorText: { fontSize: 11, color: '#EF4444', marginTop: 4 },
});
