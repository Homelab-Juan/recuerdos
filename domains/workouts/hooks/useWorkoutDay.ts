import { useActivityDay } from './useActivityDay';
import type { Exercise, Log, NoteDoc, Routine } from '@/domains/workouts/types/workout.types';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// ─── Dev telemetry (dev-only, no-op in prod) ──────────────────────────────────

function devLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) console.log(`[workout] ${event}`, data);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function monthKeyFromDayKey(dayKey: string): string {
  return dayKey.substring(0, 7);
}

function collectMonthKeys(startKey: string, endKey: string): string[] {
  const months = new Set<string>();
  let current = startKey;
  while (current <= endKey) {
    months.add(monthKeyFromDayKey(current));
    const d = new Date(current + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    current = toDayKey(d);
  }
  return Array.from(months).sort();
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Encapsulates all server subscriptions, mutations, cache management, and
 * derived display state for the workout screen on a given day.
 *
 * The caller (Workouts component) owns only UI-navigation state: weekOffset,
 * selectedDayKey, and plannerVisible.  Everything else lives here.
 */
export function useWorkoutDay(selectedDayKey: string, plannerVisible: boolean, _weekOffset = 0) {
  // ── Latency probes ──────────────────────────────────────────────────────
  const dayOpenTimeRef = useRef<number | null>(Date.now());
  const prevSessionRequestTimeRef = useRef<number | null>(null);
  const prevSessionDayKeyRef = useRef<string | null>(null);

  const monthKey = monthKeyFromDayKey(selectedDayKey);

  // ── Server subscriptions ────────────────────────────────────────────────
  const dayContext = useCachedQuery(api.workout.calendar.getTodayContext, { dayKey: selectedDayKey });
  const routineId: Id<'fitness_routines'> | undefined = dayContext?.routine._id;

  const exercises = useCachedQuery(
    api.workout.routines.getExercises,
    routineId ? { routineId } : 'skip',
  ) as Exercise[] | undefined;

  const sessionData = useCachedQuery(api.workout.workoutLogs.getSessionData, { dayKey: selectedDayKey });

  const exerciseIds = exercises?.map((e) => e._id);

  const previousLogs = useCachedQuery(
    api.workout.workoutLogs.getPreviousLogsForExercises,
    exerciseIds && exerciseIds.length > 0
      ? { exerciseIds, beforeDayKey: selectedDayKey }
      : 'skip',
  );

  const previousNotes = useCachedQuery(
    api.workout.workoutLogs.getPreviousNotesForExercises,
    exerciseIds && exerciseIds.length > 0
      ? { exerciseIds, beforeDayKey: selectedDayKey }
      : 'skip',
  );

  const plannerRoutinesData = useCachedQuery(
    api.workout.routines.listAll,
    plannerVisible ? {} : 'skip',
  );

  // Cover the full day strip (365 past + 7 future) so achievement tier
  // badges render correctly for all visible days, not just the current week.
  // Computed once outside render — same calendar day won't cause re-subscriptions.
  const today = new Date();
  const stripStartKey = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 365));
  const stripEndKey   = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));

  const weekVolume = useCachedQuery(api.workout.workoutLogs.getVolumeForRange, {
    startKey: stripStartKey,
    endKey: stripEndKey,
  });
  const { ingestedWorkouts, stepsHistory, healthSetup, stepsDashboard } = useActivityDay(selectedDayKey);

  // Fetch per-month goals for all visible months in the strip
  const visibleMonthKeys = useMemo(
    () => collectMonthKeys(stripStartKey, stripEndKey),
    [stripStartKey, stripEndKey],
  );
  const monthlyGoalsData = useCachedQuery(
    api["health/dashboard"].getStepsGoalsForRange,
    visibleMonthKeys.length > 0 ? { monthKeys: visibleMonthKeys } : 'skip',
  );

  // ── Mutations ───────────────────────────────────────────────────────────
  const logSet = useConvexMutation(api.workout.workoutLogs.logSet);
  const upsertNote = useConvexMutation(api.workout.workoutLogs.upsertExerciseNote);
  const assignRoutine = useConvexMutation(api.workout.calendar.assignRoutine);
  const unassignDay = useConvexMutation(api.workout.calendar.unassignDay);
  const setMonthlyStepsGoal = useConvexMutation(api["health/steps"].setMonthlyStepsGoal);

  const [editingStepsGoal, setEditingStepsGoal] = useState(false);

  const handleLog = useCallback(
    (exerciseId: Id<'fitness_exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => {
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
    (exerciseId: Id<'fitness_exercises'>, notes: string) => {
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

  const handleAssignRoutine = useCallback(
    (nextRoutineId: Id<'fitness_routines'>) => assignRoutine({ dayKey: selectedDayKey, routineId: nextRoutineId }),
    [assignRoutine, selectedDayKey],
  );

  const handleUnassignDay = useCallback(
    () => unassignDay({ dayKey: selectedDayKey }),
    [selectedDayKey, unassignDay],
  );

  const handleSaveStepsGoal = useCallback(
    async (value: string) => {
      const parsed = Number.parseInt(value.trim(), 10);
      if (Number.isNaN(parsed) || parsed <= 0) return;
      try {
        await setMonthlyStepsGoal({ monthKey, dailyGoalSteps: parsed });
      } finally {
        setEditingStepsGoal(false);
      }
    },
    [setMonthlyStepsGoal, monthKey],
  );

  const handleStartEditingStepsGoal = useCallback(() => {
    setEditingStepsGoal(true);
  }, []);

  // ── Derived display values ───────────────────────────────────────────────
  const displayContext = dayContext;
  const displayExercises = (exercises ?? []) as Exercise[];
  const displayLogs = (sessionData?.logs ?? []) as Log[];
  const displayNotes = (sessionData?.notes ?? []) as NoteDoc[];
  const displayPreviousNotes = (previousNotes ?? []) as NoteDoc[];
  const displayPreviousLogs = (previousLogs ?? []) as Log[];

  const isLoading = displayContext === undefined;

  const goalForMonth = healthSetup?.goalForMonth;
  const defaultDailyGoalSteps = healthSetup?.defaultDailyGoalSteps;

  // Resolve per-day steps goal using month-specific goals from range query
  const stepsGoalByMonth = useMemo(() => {
    const map = new Map<string, { goal: number }>();
    if (monthlyGoalsData) {
      for (const [mk, data] of Object.entries(monthlyGoalsData)) {
        map.set(mk, { goal: (data as { goal: number }).goal });
      }
    }
    // Ensure the current month's goal is always resolved
    if (!map.has(monthKey) && goalForMonth !== undefined) {
      map.set(monthKey, { goal: goalForMonth });
    }
    return map;
  }, [monthlyGoalsData, monthKey, goalForMonth]);

  const workoutDoneFromLogsByDayKey = Object.fromEntries(
    (weekVolume ?? []).map((row) => [row.dayKey, row.volume > 0]),
  ) as Record<string, boolean>;

  const workoutDoneFromIngestionByDayKey = Object.fromEntries(
    (ingestedWorkouts ?? []).map((workout) => [workout.dayKey, true]),
  ) as Record<string, boolean>;

  const workoutDoneByDayKey = {
    ...workoutDoneFromLogsByDayKey,
    ...workoutDoneFromIngestionByDayKey,
  };

  // Map every entry in stepsHistory. Use month-specific goal per day.
  const stepsReachedByDayKey = Object.fromEntries(
    (stepsHistory ?? []).map((entry) => {
      const dayMonthKey = monthKeyFromDayKey(entry.dayKey);
      const resolvedGoal = stepsGoalByMonth.get(dayMonthKey)?.goal ?? goalForMonth;
      const reached = resolvedGoal
        ? entry.steps >= resolvedGoal
        : entry.steps > 0;
      return [entry.dayKey, reached];
    }),
  ) as Record<string, boolean>;

  const stepsForSelectedDay =
    stepsDashboard?.todaySteps ?? stepsHistory?.find((entry) => entry.dayKey === selectedDayKey)?.steps ?? 0;

  const stepsGauge = {
    todaySteps: stepsDashboard?.todaySteps ?? 0,
    remainingDays: stepsDashboard?.remainingDays ?? 0,
    averageDailySteps: stepsDashboard?.currentAverageDailySteps ?? 0,
    monthlyGoalDailySteps: stepsDashboard?.monthlyGoalDailySteps,
    requiredDailySteps: stepsDashboard?.requiredDailySteps ?? 0,
    remainingMonthlySteps: stepsDashboard?.remainingSteps ?? 0,
  };

  // Median and suggestion: compute the median daily steps for the current
  // month (based on selectedDayKey) and produce a "fancy" suggested daily
  // goal for next month rounded up to the next 100 (9100, 9200, ...).
  const medianDailySteps = useMemo(() => {
    const hist = (stepsDashboard?.stepsHistory ?? stepsHistory ?? []) as
      | { dayKey: string; steps: number }[]
      | undefined;
    if (!hist || hist.length === 0) return undefined;
    try {
      const sel = new Date(selectedDayKey + 'T12:00:00');
      const selMonth = sel.getMonth();
      const selYear = sel.getFullYear();
      const monthVals = hist
        .filter((e) => {
          if (!e?.dayKey) return false;
          const d = new Date(e.dayKey + 'T12:00:00');
          return d.getMonth() === selMonth && d.getFullYear() === selYear && typeof e.steps === 'number';
        })
        .map((e) => e.steps)
        .filter((s) => typeof s === 'number');
      if (monthVals.length === 0) return undefined;
      monthVals.sort((a, b) => a - b);
      const mid = Math.floor(monthVals.length / 2);
      return monthVals.length % 2 === 1
        ? monthVals[mid]
        : Math.round((monthVals[mid - 1] + monthVals[mid]) / 2);
    } catch {
      return undefined;
    }
  }, [stepsDashboard, stepsHistory, selectedDayKey]);

  const suggestedNextMonthlyDailyGoal = useMemo(() => {
    if (!medianDailySteps) return undefined;
    return Math.ceil(medianDailySteps / 100) * 100;
  }, [medianDailySteps]);

  const monthlyGoalAchieved =
    stepsDashboard?.remainingSteps !== undefined && stepsDashboard?.remainingSteps === 0 &&
    stepsDashboard?.monthlyGoalDailySteps !== undefined;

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
    stepsReachedByDayKey,
    workoutDoneByDayKey,
    // Selected-day step metrics
    stepsForSelectedDay,
    stepsGauge,
    // Median & suggestion when monthly goal achieved
    medianDailySteps,
    suggestedNextMonthlyDailyGoal,
    monthlyGoalAchieved,
    // Steps goal editing
    goalForMonth,
    defaultDailyGoalSteps,
    editingStepsGoal,
    handleSaveStepsGoal,
    handleStartEditingStepsGoal,
    // Derived IDs used by caller
    routineId,
    plannerLoading: plannerVisible && plannerRoutinesData === undefined,
    plannerRoutines: (plannerRoutinesData ?? []) as Routine[],
    // Handlers
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    // Allow caller to reset the day-open latency probe on manual navigation
    resetDayOpenProbe: () => { dayOpenTimeRef.current = Date.now(); },
  };
}
