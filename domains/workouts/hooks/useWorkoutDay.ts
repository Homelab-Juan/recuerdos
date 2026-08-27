import type { Exercise, Log, NoteDoc, Routine } from '@/domains/workouts/types/workout.types';
import { useCurrentUserId } from '@/lib/auth';
import { routineRepository, trackerRepository, workoutRepository } from '@/lib/repositories';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import { useActivityDay } from './useActivityDay';
import type { ExerciseId, RoutineId } from '@/lib/types/branded';
import type { CalendarAssignment, ExerciseNote, WorkoutLog } from '@/lib/types/fitness';
import type { HealthTracker } from '@/lib/types/health';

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

export function useWorkoutDay(selectedDayKey: string, plannerVisible: boolean, _weekOffset = 0, pastDays = 14) {
  const userId = useCurrentUserId();
  const { refreshKey: calendarRefreshKey, writeCount: calendarWriteCount } = useSwipeableTab(['fitness_calendar_assignments', 'fitness_routines']);
  const { refreshKey: exerciseRefreshKey, writeCount: exerciseWriteCount } = useSwipeableTab(['fitness_routines', 'fitness_exercises']);
  const { refreshKey: logRefreshKey, writeCount: logWriteCount } = useSwipeableTab(['fitness_workout_logs', 'fitness_exercise_notes']);
  const { refreshKey: routineRefreshKey, writeCount: routineWriteCount } = useSwipeableTab(['fitness_routines']);
  const { refreshKey: workoutRefreshKey, writeCount: workoutWriteCount } = useSwipeableTab(['fitness_workouts', 'fitness_workout_logs']);
  const dayOpenTimeRef = useRef<number | null>(Date.now());
  const prevSessionRequestTimeRef = useRef<number | null>(null);
  const prevSessionDayKeyRef = useRef<string | null>(null);

  const monthKey = monthKeyFromDayKey(selectedDayKey);

  // ── Local state (fitness data from repositories) ─────────────────────
  const [assignment, setAssignment] = useState<CalendarAssignment | null | undefined>(undefined);
  const [assignmentRoutineName, setAssignmentRoutineName] = useState<string | undefined>(undefined);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [rawLogs, setRawLogs] = useState<WorkoutLog[]>([]);
  const [rawNotes, setRawNotes] = useState<ExerciseNote[]>([]);
  const [rawPrevLogs, setRawPrevLogs] = useState<WorkoutLog[]>([]);
  const [rawPrevNotes, setRawPrevNotes] = useState<ExerciseNote[]>([]);
  const [plannerRoutines, setPlannerRoutines] = useState<Routine[]>([]);
  const [weekVolume, setWeekVolume] = useState<{ dayKey: string; volume: number }[]>([]);

  const routineId: RoutineId | undefined = assignment?.routineId;
  const exerciseIds = useMemo(() => exercises.map((e) => e.id), [exercises]);

  // ── Load calendar assignment ─────────────────────────────────────────
  useEffect(() => {
    if (!userId) { setAssignment(undefined); return; }
    let cancelled = false;
    workoutRepository.getAssignmentForDay(userId, selectedDayKey).then((a) => {
      if (cancelled) return;
      setAssignment(a);
      if (a) {
        routineRepository.getById(a.routineId).then((r) => {
          if (!cancelled) setAssignmentRoutineName(r?.name);
        });
      } else {
        setAssignmentRoutineName(undefined);
      }
    });
    return () => { cancelled = true; };
  }, [userId, selectedDayKey, calendarRefreshKey, calendarWriteCount]);

  // ── Load exercises when routine is known ──────────────────────────────
  const prevRoutineRef = useRef<RoutineId | undefined>(undefined);
  useEffect(() => {
    if (!userId || !routineId) {
      if (prevRoutineRef.current !== undefined) {
        setExercises([]);
        setRawPrevLogs([]);
        setRawPrevNotes([]);
        prevRoutineRef.current = undefined;
      }
      return;
    }
    prevRoutineRef.current = routineId;
    let cancelled = false;
    routineRepository.listExercises(routineId).then((refs) => {
      if (cancelled) return;
      setExercises(refs.map((ref) => ({
        id: ref.exerciseId,
        name: ref.name,
        sets: ref.sets,
        reps: ref.reps,
        trackSides: ref.trackSides,
        notes: ref.notes,
      })));
    });
    return () => { cancelled = true; };
  }, [userId, routineId, exerciseRefreshKey, exerciseWriteCount]);

  // ── Load session data (logs + notes for the selected day) ────────────
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    Promise.all([
      workoutRepository.getLogsForDay(userId, selectedDayKey),
      workoutRepository.getNotesForDay(userId, selectedDayKey),
    ]).then(([logsData, notesData]) => {
      if (cancelled) return;
      setRawLogs(logsData);
      setRawNotes(notesData);
    });
    return () => { cancelled = true; };
  }, [userId, selectedDayKey, logRefreshKey, logWriteCount]);

  // ── Previous logs/notes ──────────────────────────────────────────────
  useEffect(() => {
    if (!userId || exerciseIds.length === 0) return;
    let cancelled = false;
    Promise.all([
      workoutRepository.getPreviousLogsForExercises(userId, exerciseIds, selectedDayKey),
      workoutRepository.getPreviousNotesForExercises(userId, exerciseIds, selectedDayKey),
    ]).then(([logsData, notesData]) => {
      if (cancelled) return;
      setRawPrevLogs(logsData);
      setRawPrevNotes(notesData);
    });
    return () => { cancelled = true; };
  }, [userId, exerciseIds, selectedDayKey, logRefreshKey, logWriteCount]);

  // ── Load planner routines ────────────────────────────────────────────
  useEffect(() => {
    if (!userId || !plannerVisible) { setPlannerRoutines([]); return; }
    let cancelled = false;
    routineRepository.list(userId).then((data) => {
      if (cancelled) return;
      setPlannerRoutines(data.map((r) => ({ id: r.id, name: r.name })));
    });
    return () => { cancelled = true; };
  }, [userId, plannerVisible, routineRefreshKey, routineWriteCount]);

  // ── Volume for range ─────────────────────────────────────────────────
  const today = new Date();
  const stripStartKey = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - pastDays));
  const stripEndKey   = toDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    workoutRepository.getVolumeForRange(userId, stripStartKey, stripEndKey).then((data) => {
      if (cancelled) return;
      setWeekVolume(data);
    });
    return () => { cancelled = true; };
  }, [userId, stripStartKey, stripEndKey, workoutRefreshKey, workoutWriteCount]);

  // ── Local health/steps data ─────────────────────────────────────────
  const { ingestedWorkouts, stepsHistory, healthSetup, stepsDashboard, stepsTracker, refreshSteps } = useActivityDay(selectedDayKey);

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
      const promise = workoutRepository.logSet(userId, { exerciseId, dayKey: selectedDayKey, setNumber, reps, weight, ...(side ? { side } : {}) });
      promise.then(
        ({ data }) => {
          devLog('set_save_ok', { exerciseId, setNumber, side, ms: Date.now() - t0 });
          setRawLogs((prev) => {
            const idx = prev.findIndex((l) => l.exerciseId === exerciseId && l.setNumber === setNumber && l.side === (side ?? undefined));
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = data;
              return next;
            }
            return [...prev, data];
          });
        },
        (err: unknown) => devLog('set_save_fail', { exerciseId, setNumber, side, ms: Date.now() - t0, error: String(err) }),
      );
      return promise;
    },
    [userId, selectedDayKey],
  );

  const handleSaveNote = useCallback(
    (exerciseId: ExerciseId, notes: string) => {
      if (!userId) return Promise.resolve();
      const t0 = Date.now();
      const promise = workoutRepository.upsertNote(userId, { exerciseId, dayKey: selectedDayKey, notes });
      promise.then(
        ({ data }) => {
          devLog('note_save_ok', { exerciseId, ms: Date.now() - t0 });
          setRawNotes((prev) => {
            const idx = prev.findIndex((n) => n.exerciseId === exerciseId);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = data;
              return next;
            }
            return [...prev, data];
          });
        },
        (err: unknown) => devLog('note_save_fail', { exerciseId, ms: Date.now() - t0, error: String(err) }),
      );
      return promise;
    },
    [userId, selectedDayKey],
  );

  const handleAssignRoutine = useCallback(
    (nextRoutineId: RoutineId) => {
      if (!userId) return Promise.resolve();
      return workoutRepository.assignRoutine(userId, selectedDayKey, nextRoutineId).then(async ({ data }) => {
        setAssignment(data);
        const r = await routineRepository.getById(nextRoutineId);
        setAssignmentRoutineName(r?.name);
      });
    },
    [userId, selectedDayKey],
  );

  const handleUnassignDay = useCallback(
    () => {
      if (!userId) return Promise.resolve();
      return workoutRepository.unassignDay(userId, selectedDayKey).then(() => {
        setAssignment(null);
        setAssignmentRoutineName(undefined);
      });
    },
    [userId, selectedDayKey],
  );

  const handleSaveStepsGoal = useCallback(
    async (value: string) => {
      if (!userId) return;
      const parsed = Number.parseInt(value.trim(), 10);
      if (Number.isNaN(parsed) || parsed <= 0) return;
      try {
        const now = Date.now();
        const monthlyGoals = {
          ...(stepsTracker?.config?.monthlyGoals as Record<string, { goal: number; updatedAt?: number }> | undefined),
          [monthKey]: { goal: parsed, updatedAt: now },
        };
        if (stepsTracker) {
          await trackerRepository.update(stepsTracker.id, {
            config: { ...stepsTracker.config, monthlyGoals },
          });
        } else {
          await trackerRepository.create({
            userId,
            type: 'steps',
            name: 'Steps',
            enabled: true,
            sortOrder: 0,
            config: {
              unit: 'steps',
              defaultDailyGoalSteps: parsed,
              monthlyGoals,
            },
          });
        }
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

  const isLoading = assignment === undefined;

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
    plannerLoading: plannerVisible && plannerRoutines.length === 0,
    plannerRoutines,
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    resetDayOpenProbe: () => { dayOpenTimeRef.current = Date.now(); },
  };
}
