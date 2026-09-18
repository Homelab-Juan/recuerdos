import type { Log, NoteDoc } from '@/domains/workouts/types/workout.types';
import { useCurrentUserId } from '@/lib/auth';
import { routineRepository, workoutRepository } from '@/lib/repositories';
import { saveStepsGoal } from '@/lib/repositories/health/stepsGoal';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import { useActivityDay } from './useActivityDay';
import { useWorkoutList } from './useWorkoutList';
import { workoutToDetail } from '../workoutDetail';
import type { ExerciseId, RoutineId } from '@/lib/types/branded';
import type { ExerciseNote, WorkoutDetail, WorkoutLog } from '@/lib/types/fitness';
import { useStaleWhileRevalidate } from '@/shared/hooks';

function devLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) console.log(`[workout] ${event}`, data);
}

function monthKeyFromDayKey(dayKey: string): string {
  return dayKey.substring(0, 7);
}

function logFromRepo(r: WorkoutLog): Log {
  return { exerciseId: r.exerciseId, setNumber: r.setNumber, reps: r.reps, weight: r.weight, side: r.side };
}

function noteFromRepo(r: ExerciseNote): NoteDoc {
  return { exerciseId: r.exerciseId, notes: r.notes };
}

export function useWorkoutDay(selectedDayKey: string, plannerVisible = false, pastDays = 14) {
  const userId = useCurrentUserId();
  const { refreshKey: calendarRefreshKey, writeCount: calendarWriteCount } = useSwipeableTab(['fitness_calendar_assignments', 'fitness_routines']);
  const { refreshKey: exerciseRefreshKey, writeCount: exerciseWriteCount } = useSwipeableTab(['fitness_routines', 'fitness_exercises']);
  const { refreshKey: logRefreshKey, writeCount: logWriteCount } = useSwipeableTab(['fitness_workout_logs', 'fitness_exercise_notes']);
  const { refreshKey: routineRefreshKey, writeCount: routineWriteCount } = useSwipeableTab(['fitness_routines']);
  const { refreshKey: workoutRefreshKey, writeCount: workoutWriteCount } = useSwipeableTab(['fitness_workouts', 'fitness_workout_logs']);
  const { refreshKey: workoutListRefreshKey, writeCount: workoutListWriteCount } = useSwipeableTab(['fitness_workouts']);
  const [initialDayOpenTime] = useState(() => Date.now());
  const dayOpenTimeRef = useRef<number | null>(initialDayOpenTime);
  const prevSessionRequestTimeRef = useRef<number | null>(null);
  const prevSessionDayKeyRef = useRef<string | null>(null);
  type PendingWrite<T> = { sequence: number; value: T; result?: T; failed?: boolean };
  type WriteState<T> = { base: T | undefined; writes: Map<number, PendingWrite<T>> };
  const logWritesRef = useRef(new Map<string, WriteState<WorkoutLog>>());
  const noteWritesRef = useRef(new Map<string, WriteState<ExerciseNote>>());
  const writeSequenceRef = useRef(0);
  const writeScope = `${userId}:${selectedDayKey}`;
  const activeWriteScopeRef = useRef(writeScope);

  useEffect(() => {
    activeWriteScopeRef.current = writeScope;
  }, [writeScope]);

  useEffect(() => {
    logWritesRef.current.clear();
    noteWritesRef.current.clear();
  }, [userId, selectedDayKey]);

  // Writes are replayed in sequence order, so overlapping saves cannot roll back
  // a newer optimistic value when an older request settles later.
  const reconcileWrite = useCallback(<T,>(
    result: { updateData: (updater: (current: T[] | undefined) => T[]) => void },
    states: Map<string, WriteState<T>>,
    key: string,
    sequence: number,
    success: T | undefined,
    matches: (value: T) => boolean,
  ) => {
    const state = states.get(key);
    if (!state) return;
    const write = state.writes.get(sequence);
    if (!write) return;
    write.result = success;
    write.failed = success === undefined;
    const latest = [...state.writes.values()]
      .filter((entry) => !entry.failed)
      .sort((a, b) => a.sequence - b.sequence)
      .at(-1);
    const replacement = latest?.result ?? latest?.value ?? state.base;
    result.updateData((current = []) => {
      const withoutTarget = current.filter((value) => !matches(value));
      return replacement === undefined ? withoutTarget : [...withoutTarget, replacement];
    });
    if ([...state.writes.values()].every((entry) => entry.failed !== undefined || entry.result !== undefined)) states.delete(key);
  }, []);

  const monthKey = monthKeyFromDayKey(selectedDayKey);
  const today = new Date();
  const stripStartKey = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - pastDays));
  const stripEndKey = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));

  const assignmentResult = useStaleWhileRevalidate(
    useCallback(() => userId ? workoutRepository.getAssignmentForDay(userId, selectedDayKey) : Promise.resolve(null), [userId, selectedDayKey]),
    { enabled: Boolean(userId), userId: userId ?? undefined, queryKey: 'fitness.assignment.day', resourceKey: selectedDayKey, refreshKey: `${calendarRefreshKey}:${calendarWriteCount}` },
  );
  // Pass a resolved null (no assignment) through: the empty state checks
  // `displayContext === null`, while undefined keeps meaning loading or a
  // stale dayKey mismatch (audit #19).
  const assignmentResultData = assignmentResult.data;
  const assignment = assignmentResultData === undefined || assignmentResultData === null
    ? assignmentResultData
    : assignmentResultData.dayKey === selectedDayKey ? assignmentResultData : undefined;
  const routineId: RoutineId | undefined = assignment?.routineId;
  const routineNameResult = useStaleWhileRevalidate(
    useCallback(() => routineId ? routineRepository.getById(routineId).then((r) => r?.name) : Promise.resolve(undefined), [routineId]),
    { enabled: Boolean(routineId), userId: userId ?? undefined, queryKey: 'fitness.routine.name', resourceKey: routineId, refreshKey: `${calendarRefreshKey}:${calendarWriteCount}` },
  );
  const exercisesResult = useStaleWhileRevalidate(
    useCallback(() => routineId ? routineRepository.listExercises(routineId).then((refs) => refs.map((ref) => ({ id: ref.exerciseId, name: ref.name, sets: ref.sets, reps: ref.reps, trackSides: ref.trackSides, notes: ref.notes }))) : Promise.resolve([]), [routineId]),
    { enabled: Boolean(routineId), userId: userId ?? undefined, queryKey: 'fitness.routine.exercises', resourceKey: routineId, refreshKey: `${exerciseRefreshKey}:${exerciseWriteCount}` },
  );
  const exercises = exercisesResult.data ?? [];
  const exerciseIds = useMemo(() => exercises.map((e) => e.id), [exercises]);
  const logsResult = useStaleWhileRevalidate(useCallback(() => userId ? workoutRepository.getLogsForDay(userId, selectedDayKey) : Promise.resolve([]), [userId, selectedDayKey]), { enabled: Boolean(userId), userId: userId ?? undefined, queryKey: 'fitness.logs.day', resourceKey: selectedDayKey, refreshKey: `${logRefreshKey}:${logWriteCount}` });
  const notesResult = useStaleWhileRevalidate(useCallback(() => userId ? workoutRepository.getNotesForDay(userId, selectedDayKey) : Promise.resolve([]), [userId, selectedDayKey]), { enabled: Boolean(userId), userId: userId ?? undefined, queryKey: 'fitness.notes.day', resourceKey: selectedDayKey, refreshKey: `${logRefreshKey}:${logWriteCount}` });
  const prevLogsResult = useStaleWhileRevalidate(useCallback(() => userId && assignment && exerciseIds.length ? workoutRepository.getPreviousLogsForExercises(userId, exerciseIds, selectedDayKey) : Promise.resolve([]), [userId, assignment, exerciseIds, selectedDayKey]), { enabled: Boolean(userId && assignment && exerciseIds.length), userId: userId ?? undefined, queryKey: 'fitness.logs.previous', resourceKey: `${selectedDayKey}:${exerciseIds.join(',')}`, refreshKey: `${logRefreshKey}:${logWriteCount}` });
  const prevNotesResult = useStaleWhileRevalidate(useCallback(() => userId && assignment && exerciseIds.length ? workoutRepository.getPreviousNotesForExercises(userId, exerciseIds, selectedDayKey) : Promise.resolve([]), [userId, assignment, exerciseIds, selectedDayKey]), { enabled: Boolean(userId && assignment && exerciseIds.length), userId: userId ?? undefined, queryKey: 'fitness.notes.previous', resourceKey: `${selectedDayKey}:${exerciseIds.join(',')}`, refreshKey: `${logRefreshKey}:${logWriteCount}` });
  const plannerResult = useStaleWhileRevalidate(useCallback(() => userId ? routineRepository.list(userId).then((data) => data.map((r) => ({ id: r.id, name: r.name }))) : Promise.resolve([]), [userId]), { enabled: Boolean(userId && plannerVisible), userId: userId ?? undefined, queryKey: 'fitness.routines.planner', resourceKey: 'all', refreshKey: `${routineRefreshKey}:${routineWriteCount}` });
  const volumeResult = useStaleWhileRevalidate(useCallback(() => userId ? workoutRepository.getVolumeForRange(userId, stripStartKey, stripEndKey) : Promise.resolve([]), [userId, stripStartKey, stripEndKey]), { enabled: Boolean(userId), userId: userId ?? undefined, queryKey: 'fitness.volume.range', resourceKey: `${stripStartKey}:${stripEndKey}`, refreshKey: `${workoutRefreshKey}:${workoutWriteCount}` });
  const dayWorkoutsResult = useWorkoutList(90, `${workoutListRefreshKey}:${workoutListWriteCount}`, selectedDayKey);
  const assignmentRoutineName = routineNameResult.data;
  const rawLogs = logsResult.data ?? [];
  const rawNotes = notesResult.data ?? [];
  const rawPrevLogs = prevLogsResult.data ?? [];
  const rawPrevNotes = prevNotesResult.data ?? [];
  const plannerRoutines = plannerResult.data ?? [];
  const weekVolume = volumeResult.data ?? [];

  // ── Local health/steps data ─────────────────────────────────────────
  const activityDay = useActivityDay(selectedDayKey);
  const { ingestedWorkouts, stepsHistory, healthSetup, stepsDashboard, stepsTracker, refreshSteps } = activityDay;

  const monthlyGoalsData = useMemo(() => {
    const goals: Record<string, { goal: number; isOverride: boolean }> = {};
    const monthlyGoals = stepsTracker?.config?.monthlyGoals as
      | Record<string, { goal: number; updatedAt?: number }>
      | undefined;
    if (monthlyGoals) {
      for (const [mk, data] of Object.entries(monthlyGoals)) {
        if (data && typeof data.goal === 'number' && data.goal > 0) {
          goals[mk] = { goal: data.goal, isOverride: true };
        }
      }
    }
    return goals;
  }, [stepsTracker]);

  const [editingStepsGoal, setEditingStepsGoal] = useState(false);

  const handleLog = useCallback(
    (exerciseId: ExerciseId, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => {
      if (!userId) return Promise.resolve();
      const t0 = Date.now();
      const key = `${exerciseId}:${setNumber}:${side ?? ''}`;
      const sequence = ++writeSequenceRef.current;
      const optimistic: WorkoutLog = {
        id: `optimistic-log-${sequence}`,
        userId,
        exerciseId,
        dayKey: selectedDayKey,
        setNumber,
        reps,
        weight,
        ...(side ? { side } : {}),
        createdAt: t0,
        updatedAt: t0,
      };
      let state = logWritesRef.current.get(key);
      if (!state) {
        state = { base: undefined, writes: new Map() };
        logWritesRef.current.set(key, state);
      }
      const writeState = state;
      logsResult.updateData((current = []) => {
        if (writeState.base === undefined) writeState.base = current.find((l) => l.exerciseId === exerciseId && l.setNumber === setNumber && l.side === (side ?? undefined));
        writeState.writes.set(sequence, { sequence, value: optimistic });
        return [...current.filter((l) => !(l.exerciseId === exerciseId && l.setNumber === setNumber && l.side === (side ?? undefined))), optimistic];
      });
      const promise = workoutRepository.logSet(userId, { exerciseId, dayKey: selectedDayKey, setNumber, reps, weight, ...(side ? { side } : {}) });
      promise.then(
        ({ data }) => {
          devLog('set_save_ok', { exerciseId, setNumber, side, ms: Date.now() - t0 });
          if (activeWriteScopeRef.current === writeScope) reconcileWrite(logsResult, logWritesRef.current, key, sequence, data, (l) => l.exerciseId === exerciseId && l.setNumber === setNumber && l.side === (side ?? undefined));
        },
        (err: unknown) => {
          devLog('set_save_fail', { exerciseId, setNumber, side, ms: Date.now() - t0, error: String(err) });
          if (activeWriteScopeRef.current === writeScope) reconcileWrite(logsResult, logWritesRef.current, key, sequence, undefined, (l) => l.exerciseId === exerciseId && l.setNumber === setNumber && l.side === (side ?? undefined));
        },
      );
      return promise;
    },
    [userId, selectedDayKey],
  );

  const handleSaveNote = useCallback(
    (exerciseId: ExerciseId, notes: string) => {
      if (!userId) return Promise.resolve();
      const t0 = Date.now();
      const key = String(exerciseId);
      const sequence = ++writeSequenceRef.current;
      const optimistic: ExerciseNote = { id: `optimistic-note-${sequence}`, userId, exerciseId, dayKey: selectedDayKey, notes, createdAt: t0, updatedAt: t0 };
      let state = noteWritesRef.current.get(key);
      if (!state) {
        state = { base: undefined, writes: new Map() };
        noteWritesRef.current.set(key, state);
      }
      const writeState = state;
      notesResult.updateData((current = []) => {
        if (writeState.base === undefined) writeState.base = current.find((n) => n.exerciseId === exerciseId);
        writeState.writes.set(sequence, { sequence, value: optimistic });
        return [...current.filter((n) => n.exerciseId !== exerciseId), optimistic];
      });
      const promise = workoutRepository.upsertNote(userId, { exerciseId, dayKey: selectedDayKey, notes });
      promise.then(
        ({ data }) => {
          devLog('note_save_ok', { exerciseId, ms: Date.now() - t0 });
          if (activeWriteScopeRef.current === writeScope) reconcileWrite(notesResult, noteWritesRef.current, key, sequence, data, (n) => n.exerciseId === exerciseId);
        },
        (err: unknown) => {
          devLog('note_save_fail', { exerciseId, ms: Date.now() - t0, error: String(err) });
          if (activeWriteScopeRef.current === writeScope) reconcileWrite(notesResult, noteWritesRef.current, key, sequence, undefined, (n) => n.exerciseId === exerciseId);
        },
      );
      return promise;
    },
    [userId, selectedDayKey],
  );

  const handleAssignRoutine = useCallback(
    (nextRoutineId: RoutineId) => {
      if (!userId) return Promise.resolve();
      return workoutRepository.assignRoutine(userId, selectedDayKey, nextRoutineId).then(async ({ data }) => {
        assignmentResult.updateData(data);
        const r = await routineRepository.getById(nextRoutineId);
        routineNameResult.updateData(r?.name);
      });
    },
    [userId, selectedDayKey],
  );

  const handleUnassignDay = useCallback(
    () => {
      if (!userId) return Promise.resolve();
      return workoutRepository.unassignDay(userId, selectedDayKey).then(() => {
        assignmentResult.updateData(null);
        routineNameResult.updateData(undefined);
      });
    },
    [userId, selectedDayKey],
  );

  const handleSaveWorkoutMetadata = useCallback(
    (workoutId: string, data: { url?: string; lugar?: string }) => {
      if (!userId) return Promise.resolve(null);
      return workoutRepository.updateUserMetadata(userId, workoutId, data);
    },
    [userId],
  );

  const handleDeleteWorkout = useCallback(
    (workoutId: string) => {
      if (!userId) return Promise.resolve(null);
      return workoutRepository.deleteWorkout(userId, workoutId);
    },
    [userId],
  );

  const handleSaveStepsGoal = useCallback(
    async (value: string) => {
      if (!userId) return;
      const parsed = Number.parseInt(value.trim(), 10);
      if (Number.isNaN(parsed) || parsed <= 0) return;
      try {
        await saveStepsGoal({ userId, tracker: stepsTracker ?? null, monthKey, goal: parsed });
        refreshSteps();
      } finally {
        setEditingStepsGoal(false);
      }
    },
    [monthKey, stepsTracker, userId, refreshSteps],
  );

  const handleStartEditingStepsGoal = useCallback(() => {
    setEditingStepsGoal(true);
  }, []);

  // ── Derived display values ───────────────────────────────────────────
  const dayWorkouts = useMemo(() => (dayWorkoutsResult.data ?? []).map(workoutToDetail), [dayWorkoutsResult.data]);

  const displayContext = assignment && assignmentRoutineName
    ? { routine: { id: assignment.routineId, name: assignmentRoutineName } }
    : assignment === null
      ? null
      : undefined;

  const displayExercises = exercises;
  const displayLogs = rawLogs.map(logFromRepo);
  const displayNotes = rawNotes.map(noteFromRepo);
  const displayPreviousNotes = rawPrevNotes.map(noteFromRepo);
  const displayPreviousLogs = rawPrevLogs.map(logFromRepo);

  const isLoading = assignmentResult.isLoading || routineNameResult.isLoading || exercisesResult.isLoading ||
    logsResult.isLoading || notesResult.isLoading || prevLogsResult.isLoading || prevNotesResult.isLoading ||
    volumeResult.isLoading || dayWorkoutsResult.isLoading || (plannerVisible && plannerResult.isLoading) || activityDay.isLoading;
  const isRefreshing = [assignmentResult, routineNameResult, exercisesResult, logsResult, notesResult,
    prevLogsResult, prevNotesResult, plannerResult, volumeResult, dayWorkoutsResult].some((result) => result.isRefreshing) || activityDay.isRefreshing;
  const error = [assignmentResult, routineNameResult, exercisesResult, logsResult, notesResult,
    prevLogsResult, prevNotesResult, plannerResult, volumeResult, dayWorkoutsResult].find((result) => result.error)?.error ?? activityDay.error;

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
    if (!map.has(monthKey) && goalForMonth !== undefined) {
      map.set(monthKey, { goal: goalForMonth });
    }
    return map;
  }, [monthlyGoalsData, monthKey, goalForMonth]);

  const workoutDoneFromLogsByDayKey = Object.fromEntries(
    weekVolume.map((row) => [row.dayKey, row.volume > 0]),
  ) as Record<string, boolean>;

  const workoutDoneFromIngestionByDayKey = Object.fromEntries(
    (ingestedWorkouts ?? []).map((workout) => [workout.dayKey, true]),
  ) as Record<string, boolean>;

  const workoutDoneByDayKey = {
    ...workoutDoneFromLogsByDayKey,
    ...workoutDoneFromIngestionByDayKey,
  };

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

  // ── Telemetry effects ───────────────────────────────────────────────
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
      rawPrevLogs.length > 0 &&
      rawPrevNotes.length > 0 &&
      prevSessionRequestTimeRef.current !== null &&
      prevSessionDayKeyRef.current === selectedDayKey
    ) {
      const ms = Date.now() - prevSessionRequestTimeRef.current;
      devLog('prev_session_latency', {
        dayKey: selectedDayKey,
        exerciseCount: exerciseIds?.length ?? 0,
        prevLogCount: rawPrevLogs.length,
        prevNoteCount: rawPrevNotes.length,
        ms,
      });
      prevSessionRequestTimeRef.current = null;
    }
  }, [rawPrevLogs, rawPrevNotes, selectedDayKey, exerciseIds]);

  return {
    isLoading,
    isRefreshing,
    error,
    displayContext,
    displayExercises,
    displayLogs,
    displayNotes,
    displayPreviousNotes,
    displayPreviousLogs,
    stepsReachedByDayKey,
    workoutDoneByDayKey,
    stepsForSelectedDay,
    stepsGauge,
    medianDailySteps,
    suggestedNextMonthlyDailyGoal,
    monthlyGoalAchieved,
    goalForMonth,
    defaultDailyGoalSteps,
    editingStepsGoal,
    handleSaveStepsGoal,
    handleStartEditingStepsGoal,
    routineId,
    plannerLoading: plannerVisible && plannerResult.isLoading,
    plannerRoutines,
    dayWorkouts,
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    handleSaveWorkoutMetadata,
    handleDeleteWorkout,
    resetDayOpenProbe: () => { dayOpenTimeRef.current = Date.now(); },
  };
}
