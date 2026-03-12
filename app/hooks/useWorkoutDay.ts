import { useMutation, useQuery } from 'convex/react';
import { useCallback, useEffect, useRef } from 'react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { toDayKey } from '../utils/dateUtils';

// ─── Types ────────────────────────────────────────────────────────────────────

export type Log = {
  exerciseId: Id<'exercises'>;
  setNumber: number;
  reps: number;
  weight: number;
  side?: 'left' | 'right';
};

export type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  trackSides?: boolean;
  notes?: string;
};

export type NoteDoc = { exerciseId: Id<'exercises'>; notes: string };

type CachedDay = {
  dayContext: { routine: { _id: Id<'routines'>; name: string } } | null;
  exercises: Exercise[];
  logs: Log[];
  exerciseNotes: NoteDoc[];
  previousNotes: NoteDoc[];
  previousLogs: Log[];
};

// ─── Dev telemetry (dev-only, no-op in prod) ──────────────────────────────────

const TODAY_KEY = toDayKey(new Date());

function devLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) console.log(`[workout] ${event}`, data);
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Encapsulates all server subscriptions, mutations, cache management, and
 * derived display state for the workout screen on a given day.
 *
 * The caller (Workouts component) owns only UI-navigation state: weekOffset,
 * selectedDayKey, and plannerVisible.  Everything else lives here.
 */
export function useWorkoutDay(selectedDayKey: string) {
  // ── Latency probes ──────────────────────────────────────────────────────
  const dayOpenTimeRef = useRef<number | null>(Date.now());
  const prevSessionRequestTimeRef = useRef<number | null>(null);
  const prevSessionDayKeyRef = useRef<string | null>(null);

  // ── Server subscriptions ────────────────────────────────────────────────
  const dayContext = useQuery(api.calendar.getTodayContext, { dayKey: selectedDayKey });
  const routineId: Id<'routines'> | undefined = dayContext?.routine._id;

  const exercises = useQuery(
    api.routines.getExercises,
    routineId ? { routineId } : 'skip',
  ) as Exercise[] | undefined;

  const sessionData = useQuery(api.workoutLogs.getSessionData, { dayKey: selectedDayKey });

  const exerciseIds = exercises?.map((e) => e._id);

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

  // ── Mutations ───────────────────────────────────────────────────────────
  const logSet = useMutation(api.workoutLogs.logSet);
  const upsertNote = useMutation(api.workoutLogs.upsertExerciseNote);

  const handleLog = useCallback(
    (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => {
      const t0 = Date.now();
      const promise = logSet({ exerciseId, dayKey: selectedDayKey, setNumber, reps, weight, ...(side ? { side } : {}) });
      promise.then(
        () => devLog('set_save_ok', { exerciseId, setNumber, side, ms: Date.now() - t0 }),
        (err: unknown) => devLog('set_save_fail', { exerciseId, setNumber, side, ms: Date.now() - t0, error: String(err) }),
      );
      return promise;
    },
    [logSet, selectedDayKey],
  );

  const handleSaveNote = useCallback(
    (exerciseId: Id<'exercises'>, notes: string) => {
      const t0 = Date.now();
      const promise = upsertNote({ exerciseId, dayKey: selectedDayKey, notes });
      promise.then(
        () => devLog('note_save_ok', { exerciseId, ms: Date.now() - t0 }),
        (err: unknown) => devLog('note_save_fail', { exerciseId, ms: Date.now() - t0, error: String(err) }),
      );
      return promise;
    },
    [upsertNote, selectedDayKey],
  );

  // ── Day cache ───────────────────────────────────────────────────────────
  const dayCache = useRef<Map<string, CachedDay>>(new Map());
  const exercisesReady = !routineId || exercises !== undefined;

  useEffect(() => {
    if (dayContext !== undefined && sessionData !== undefined && exercisesReady) {
      dayCache.current.set(selectedDayKey, {
        dayContext: dayContext as CachedDay['dayContext'],
        exercises: (exercises ?? []) as Exercise[],
        logs: (sessionData.logs ?? []) as Log[],
        exerciseNotes: (sessionData.notes ?? []) as NoteDoc[],
        previousNotes: (previousNotes ?? []) as NoteDoc[],
        previousLogs: (previousLogs ?? []) as Log[],
      });
    }
  }, [selectedDayKey, dayContext, exercises, sessionData, exercisesReady, previousNotes, previousLogs]);

  const cached = dayCache.current.get(selectedDayKey);

  // ── Derived display values ───────────────────────────────────────────────
  const displayContext = dayContext !== undefined ? (dayContext as CachedDay['dayContext']) : cached?.dayContext;
  const displayExercises = exercises !== undefined ? (exercises as Exercise[]) : cached?.exercises;
  const displayLogs = sessionData !== undefined ? (sessionData.logs as Log[]) : cached?.logs;
  const displayNotes = sessionData !== undefined ? (sessionData.notes as NoteDoc[]) : (cached?.exerciseNotes ?? []);
  const displayPreviousNotes = previousNotes !== undefined ? (previousNotes as NoteDoc[]) : (cached?.previousNotes ?? []);
  const displayPreviousLogs = previousLogs !== undefined ? (previousLogs as Log[]) : (cached?.previousLogs ?? []);

  const isLoading = displayContext === undefined;

  // ── Telemetry effects ────────────────────────────────────────────────────

  useEffect(() => {
    if (!isLoading && dayOpenTimeRef.current !== null) {
      devLog('day_open_latency', { dayKey: selectedDayKey, ms: Date.now() - dayOpenTimeRef.current });
      dayOpenTimeRef.current = null;
    }
  }, [isLoading, selectedDayKey]);

  useEffect(() => {
    if (exerciseIds && exerciseIds.length > 0 && prevSessionDayKeyRef.current !== selectedDayKey) {
      prevSessionRequestTimeRef.current = Date.now();
      prevSessionDayKeyRef.current = selectedDayKey;
    }
  }, [exerciseIds, selectedDayKey]);

  useEffect(() => {
    if (
      previousLogs !== undefined &&
      previousNotes !== undefined &&
      prevSessionRequestTimeRef.current !== null &&
      prevSessionDayKeyRef.current === selectedDayKey
    ) {
      const ms = Date.now() - prevSessionRequestTimeRef.current;
      devLog('prev_session_latency', {
        dayKey: selectedDayKey,
        exerciseCount: exerciseIds?.length ?? 0,
        prevLogCount: previousLogs.length,
        prevNoteCount: previousNotes.length,
        ms,
      });
      prevSessionRequestTimeRef.current = null;
    }
  }, [previousLogs, previousNotes, selectedDayKey, exerciseIds]);

  return {
    // Navigation feedback
    isLoading,
    // Display data (live or cached)
    displayContext,
    displayExercises,
    displayLogs,
    displayNotes,
    displayPreviousNotes,
    displayPreviousLogs,
    // Derived IDs used by caller
    routineId,
    // Handlers
    handleLog,
    handleSaveNote,
    // Allow caller to reset the day-open latency probe on manual navigation
    resetDayOpenProbe: () => { dayOpenTimeRef.current = Date.now(); },
  };
}

export { TODAY_KEY };
