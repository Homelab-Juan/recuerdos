import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { dayKeyToDate, toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import type { HealthQuickAction } from '../types/health.types';
import type { HealthEvent } from '@/lib/types/health';

const DEFAULT_MEDICATIONS = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
  'none',
] as const;

const DEFAULT_SIDE_EFFECTS = [
  'nausea',
  'fatigue',
  'headache',
  'constipation',
  'diarrhea',
  'bloating',
  'none',
] as const;

const INJECTION_CYCLE_LENGTH = 7;

type MedicationOption = (typeof DEFAULT_MEDICATIONS)[number];

function monthKeyFromDayKey(dayKey: string): string {
  return dayKey.substring(0, 7);
}

function dayDiff(dayKeyA: string, dayKeyB: string): number {
  const dA = new Date(dayKeyA + 'T00:00:00Z').getTime();
  const dB = new Date(dayKeyB + 'T00:00:00Z').getTime();
  return Math.round((dA - dB) / (1000 * 60 * 60 * 24));
}

function coerceMedication(value: string): MedicationOption {
  if ((DEFAULT_MEDICATIONS as readonly string[]).includes(value)) {
    return value as MedicationOption;
  }
  return 'none';
}

function dataAsRecord(data: unknown): Record<string, unknown> {
  return (data ?? {}) as Record<string, unknown>;
}

interface SetupState {
  isConfigured: boolean;
  currentWeight: number | undefined;
  currentSteps: number | undefined;
  goalForMonth: number | undefined;
  defaultDailyGoalSteps: number | undefined;
  dailyGoalCalories: number | undefined;
  goalWeight: number | undefined;
  desiredLossRate: number;
  medication: MedicationOption;
  measurementFields: string[];
}

function deriveSetupState(
  trackers: import('@/lib/types/health').HealthTracker[],
  latestWeightEvent: HealthEvent | null,
): SetupState {
  const weightTracker = trackers.find((t) => t.type === 'weight');
  const stepsTracker = trackers.find((t) => t.type === 'steps');
  const caloriesTracker = trackers.find((t) => t.type === 'calories');
  const medicationTracker = trackers.find((t) => t.type === 'medication');

  const latestWeightData = dataAsRecord(latestWeightEvent?.data);
  const currentWeight =
    typeof latestWeightData.weight === 'number' ? latestWeightData.weight : undefined;

  const weightConfig = dataAsRecord(weightTracker?.config);
  const goalWeight = typeof weightConfig.goalWeight === 'number'
    ? weightConfig.goalWeight
    : undefined;
  const desiredLossRate = typeof weightConfig.desiredLossRate === 'number'
    ? weightConfig.desiredLossRate
    : 0.5;

  const medicationConfig = dataAsRecord(medicationTracker?.config);
  const medication = coerceMedication(
    typeof medicationConfig.selectedMedication === 'string'
      ? medicationConfig.selectedMedication
      : 'none',
  );

  const measurementTracker = trackers.find((t) => t.type === 'measurement');
  const measurementConfig = dataAsRecord(measurementTracker?.config);
  const selectedFieldsRaw = Array.isArray(measurementConfig.fields)
    ? measurementConfig.fields
    : [];
  const measurementFields = selectedFieldsRaw.filter(
    (item): item is string => typeof item === 'string',
  );

  const stepsConfig = dataAsRecord(stepsTracker?.config);
  const defaultDailyGoalSteps = typeof stepsConfig.defaultDailyGoalSteps === 'number'
    ? stepsConfig.defaultDailyGoalSteps
    : undefined;

  const caloriesConfig = dataAsRecord(caloriesTracker?.config);
  const dailyGoalCaloriesRaw =
    typeof caloriesConfig.goalDailyCalories === 'number'
      ? caloriesConfig.goalDailyCalories
      : typeof caloriesConfig.goalDaily === 'number'
        ? caloriesConfig.goalDaily
        : undefined;
  const dailyGoalCalories =
    typeof dailyGoalCaloriesRaw === 'number' && dailyGoalCaloriesRaw > 0
      ? Math.round(dailyGoalCaloriesRaw)
      : undefined;

  return {
    isConfigured: Boolean(weightTracker),
    currentWeight,
    currentSteps: undefined,
    goalForMonth: undefined,
    defaultDailyGoalSteps,
    dailyGoalCalories,
    goalWeight,
    desiredLossRate,
    medication,
    measurementFields,
  };
}

interface DashboardData {
  setupReady: boolean;
  currentWeight: number | undefined;
  currentSteps: number | undefined;
  dailyGoalCalories: number | undefined;
  todaySteps: number;
  todayCalories: number;
  monthlyGoalDailySteps: number | undefined;
  weeklyGoalCalories: number | undefined;
  remainingCaloriesToday: number | undefined;
  remainingCaloriesWeek: number | undefined;
  remainingWeekDays: number | undefined;
  currentAverageDailySteps: number | undefined;
  totalStepsSoFar: number;
  targetTotalSteps: number | undefined;
  remainingSteps: number | undefined;
  remainingDays: number | undefined;
  requiredDailySteps: number | undefined;
  daysInMonth: number | undefined;
  daysPassed: number | undefined;
  goalWeight: number | undefined;
  progressPct: number | undefined;
  differenceFromGoal: number | undefined;
  estimatedGoalDayKey: string | undefined;
  desiredLossRate: number | undefined;
  medication: string;
  nextInjectionInDays: number | undefined;
  latestInjection: HealthEvent | null;
  latestSideEffects: HealthEvent | null;
  weightHistory: { dayKey: string; weight: number }[];
  stepsHistory: { dayKey: string; steps: number }[];
  latestEntries: { label: string; dayKey: string }[];
}

function buildDashboard(
  setupState: SetupState,
  trackers: import('@/lib/types/health').HealthTracker[],
  todayEvents: HealthEvent[],
  todayKey: string,
  weightHistory: { dayKey: string; weight: number }[],
): DashboardData {
  const weightTracker = trackers.find((t) => t.type === 'weight');
  const stepsTracker = trackers.find((t) => t.type === 'steps');
  const caloriesTracker = trackers.find((t) => t.type === 'calories');
  const medicationTracker = trackers.find((t) => t.type === 'medication');

  const setupReady = setupState.isConfigured;
  const currentWeight = setupState.currentWeight;
  const currentSteps = setupState.currentSteps;
  const dailyGoalCalories = setupState.dailyGoalCalories;
  const goalWeight = setupState.goalWeight;
  const desiredLossRate = setupState.desiredLossRate;
  const medication = setupState.medication;

  const todayWeightEvent = todayEvents.find(
    (e) => e.trackerType === 'weight' && typeof dataAsRecord(e.data).weight === 'number',
  );
  const todayStepsEvent = todayEvents.find(
    (e) => e.trackerType === 'steps' && typeof dataAsRecord(e.data).steps === 'number',
  );
  const todayCaloriesEvent = todayEvents.find(
    (e) => e.trackerType === 'calories' && typeof dataAsRecord(e.data).calories === 'number',
  );

  const todaySteps = todayStepsEvent
    ? Math.round(dataAsRecord(todayStepsEvent.data).steps as number)
    : 0;
  const todayCalories = todayCaloriesEvent
    ? Math.round(dataAsRecord(todayCaloriesEvent.data).calories as number)
    : 0;

  const monthlyGoalDailySteps = undefined;

  const weeklyGoalCalories = dailyGoalCalories !== undefined ? dailyGoalCalories * 7 : undefined;
  const remainingCaloriesToday = dailyGoalCalories !== undefined ? Math.max(0, dailyGoalCalories - todayCalories) : undefined;
  const remainingCaloriesWeek = weeklyGoalCalories !== undefined ? Math.max(0, weeklyGoalCalories - todayCalories) : undefined;

  const differenceFromGoal =
    currentWeight !== undefined && goalWeight !== undefined
      ? currentWeight - goalWeight
      : undefined;

  const startWeight = currentWeight;
  const progressPct =
    currentWeight !== undefined &&
    goalWeight !== undefined &&
    startWeight !== undefined &&
    startWeight > goalWeight
      ? Math.max(0, Math.min(100, ((startWeight - currentWeight) / (startWeight - goalWeight)) * 100))
      : undefined;

  let estimatedGoalDayKey: string | undefined = undefined;
  if (
    currentWeight !== undefined &&
    goalWeight !== undefined &&
    desiredLossRate !== undefined &&
    desiredLossRate > 0 &&
    currentWeight > goalWeight
  ) {
    const kgToLose = currentWeight - goalWeight;
    const daysToGoal = (kgToLose / desiredLossRate) * 7;
    const todayDate = dayKeyToDate(todayKey);
    const goalDate = new Date(todayDate.getTime() + daysToGoal * 24 * 60 * 60 * 1000);
    estimatedGoalDayKey = toDayKey(goalDate);
  }

  const hasMedicationTracking = medication !== 'none' && medicationTracker !== undefined && medicationTracker.enabled !== false;
  const intervalDays = 7;

  const injectionPayload = (data: unknown) => {
    const rec = dataAsRecord(data);
    if (rec.entryType !== 'health' || rec.subType !== 'injection') return null;
    const payload = rec.payload as Record<string, unknown> | null;
    if (!payload) return null;
    if (typeof payload.medication !== 'string') return null;
    if (typeof payload.doseMg !== 'number') return null;
    return payload;
  };

  const injectionEvent = todayEvents.find((e) => {
    if (e.trackerType !== 'medication') return false;
    return injectionPayload(e.data) !== null;
  });

  const effectsPayload = (data: unknown) => {
    const rec = dataAsRecord(data);
    if (rec.entryType !== 'health' || rec.subType !== 'injection_day_effects') return null;
    const payload = rec.payload as Record<string, unknown> | null;
    if (!payload) return null;
    if (!Array.isArray(payload.sideEffects)) return null;
    return payload;
  };

  const effectsEvent = todayEvents.find((e) => {
    if (e.trackerType !== 'medication') return false;
    const ep = effectsPayload(e.data);
    return ep !== null && (ep.sideEffects as unknown[]).length > 0;
  });

  const nextInjectionInDays =
    hasMedicationTracking && injectionEvent !== undefined
      ? Math.max(0, intervalDays - dayDiff(injectionEvent.dayKey, todayKey))
      : undefined;

  const latestEntries = todayEvents
    .filter((e) => {
      if (hasMedicationTracking) return true;
      return e.trackerType !== 'medication';
    })
    .sort((a, b) => b.occurredAt - a.occurredAt)
    .slice(0, 5)
    .map((e) => {
      const data = dataAsRecord(e.data);
      if (e.trackerType === 'weight' && data.entryType === 'weight') {
        return { label: 'dashboard.entry_weight_logged', dayKey: e.dayKey };
      }
      if (e.trackerType === 'steps' && data.entryType === 'steps') {
        return { label: 'dashboard.entry_logged', dayKey: e.dayKey };
      }
      if (e.trackerType === 'medication' && data.entryType === 'health' && data.subType === 'injection') {
        return { label: 'dashboard.entry_injection_logged', dayKey: e.dayKey };
      }
      if (e.trackerType === 'medication' && data.entryType === 'health' && data.subType === 'injection_day_effects') {
        return { label: 'dashboard.entry_side_effects', dayKey: e.dayKey };
      }
      if (e.trackerType === 'measurement' && data.entryType === 'measurements') {
        return { label: 'dashboard.entry_measurements_logged', dayKey: e.dayKey };
      }
      return { label: 'dashboard.entry_logged', dayKey: e.dayKey };
    });

  return {
    setupReady,
    currentWeight,
    currentSteps,
    dailyGoalCalories,
    todaySteps,
    todayCalories,
    monthlyGoalDailySteps,
    weeklyGoalCalories,
    remainingCaloriesToday,
    remainingCaloriesWeek,
    remainingWeekDays: undefined,
    currentAverageDailySteps: undefined,
    totalStepsSoFar: 0,
    targetTotalSteps: undefined,
    remainingSteps: undefined,
    remainingDays: undefined,
    requiredDailySteps: undefined,
    daysInMonth: undefined,
    daysPassed: undefined,
    goalWeight,
    progressPct,
    differenceFromGoal,
    estimatedGoalDayKey,
    desiredLossRate,
    medication,
    nextInjectionInDays,
    latestInjection: injectionEvent ?? null,
    latestSideEffects: effectsEvent ?? null,
    weightHistory,
    stepsHistory: [],
    latestEntries,
  };
}

interface ActiveCycleDayData {
  injectionEventId: string;
  injectionDayKey: string;
  medication: string;
  doseMg: number;
  cycleDay: number;
  cycleLength: number;
  dayKey: string;
  existingEffects: { effect: string; severity?: number }[];
  existingNotes: string;
}

function activeCycleDayFromEvent(
  event: HealthEvent | null,
): ActiveCycleDayData | null {
  if (!event) return null;
  const data = dataAsRecord(event.data);
  if (data.entryType !== 'health' || data.subType !== 'injection') return null;
  const payload = data.payload as Record<string, unknown> | null;
  if (!payload || typeof payload.medication !== 'string' || typeof payload.doseMg !== 'number') return null;

  const cycleLength = typeof event.cycleLength === 'number' && event.cycleLength > 0
    ? event.cycleLength
    : INJECTION_CYCLE_LENGTH;

  return {
    injectionEventId: event.id,
    injectionDayKey: event.dayKey,
    medication: payload.medication,
    doseMg: payload.doseMg,
    cycleDay: event.cycleDay ?? 1,
    cycleLength,
    dayKey: event.dayKey,
    existingEffects: [],
    existingNotes: '',
  };
}

export function useHealthDashboard() {
  const userId = useCurrentUserId();
  const todayKey = toDayKey(new Date());
  const { refreshKey } = useSwipeableTab();

  const [setup, setSetup] = useState<SetupState | undefined>(undefined);
  const [dashboard, setDashboard] = useState<DashboardData | null | undefined>(undefined);
  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);

  useEffect(() => {
    if (!userId) { setSetup(undefined); return; }
    let cancelled = false;

    Promise.all([
      trackerRepository.list(userId, { enabled: true }),
      trackerRepository.getDashboardData(userId, todayKey),
      trackerRepository.list(userId, { type: 'weight' }),
    ]).then(async ([trackers, dashboardData, weightTrackers]) => {
      if (cancelled) return;

      const weightTracker = weightTrackers.find((t) => t.type === 'weight');
      let weightHistory: { dayKey: string; weight: number }[] = [];
      let latestWeightEvent: HealthEvent | null = null;
      if (weightTracker) {
        const allWeightEvents = await eventRepository.listByTracker(userId, weightTracker.id, { limit: 1000 });
        weightHistory = allWeightEvents.map((e) => {
          const data = dataAsRecord(e.data);
          if (e.trackerType === 'weight' && typeof data.weight === 'number') {
            return { dayKey: e.dayKey, weight: data.weight as number };
          }
          return null;
        }).filter((x): x is { dayKey: string; weight: number } => x !== null);
        // Use the latest weight from all time, not just today
        if (allWeightEvents.length > 0) {
          latestWeightEvent = allWeightEvents[0];
        }
      }

      const setupState = deriveSetupState(trackers, latestWeightEvent);
      setSetup(setupState);

      const db = buildDashboard(setupState, trackers, dashboardData.todayEvents, todayKey, weightHistory);
      setDashboard(db);
    });

    return () => { cancelled = true; };
  }, [userId, todayKey, refreshKey]);

  const medications = useMemo(() => {
    if (setup?.medication && setup.medication !== 'none') {
      return [setup.medication, ...DEFAULT_MEDICATIONS.filter((m) => m !== setup.medication && m !== 'none'), 'none'] as const;
    }
    return DEFAULT_MEDICATIONS;
  }, [setup?.medication]);

  const sideEffects = DEFAULT_SIDE_EFFECTS as readonly string[];

  const hasMedicationTracking = setup?.medication !== 'none';

  const activeCycleDay = useMemo(() => {
    if (!userId || !dashboard) return null;
    return activeCycleDayFromEvent(dashboard.latestInjection);
  }, [userId, dashboard?.latestInjection]);

  useEffect(() => {
    if (!setup) return;
    if (!setup.isConfigured && activeAction !== null) {
      setActiveAction(null);
    }
  }, [setup, activeAction]);

  useEffect(() => {
    if (!hasMedicationTracking && (activeAction === 'injection' || activeAction === 'effects')) {
      setActiveAction(null);
    }
  }, [hasMedicationTracking, activeAction]);

  const closeAction = useCallback(() => {
    setActiveAction(null);
  }, []);

  const withClose = useCallback(<T extends (...args: never[]) => Promise<unknown>>(fn: T): T => {
    return (async (...args: Parameters<T>) => {
      try {
        return await fn(...args);
      } finally {
        setActiveAction(null);
      }
    }) as T;
  }, []);

  const handleLogWeight = withClose(async (payload: { dayKey: string; weight: number; note?: string }) => {
    if (!userId) return;
    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'weight');
    if (!tracker) return;

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'weight',
      occurredAt: now,
      dayKey: payload.dayKey,
      data: {
        entryType: 'weight' as const,
        weight: payload.weight,
        ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleLogInjection = withClose(async (payload: { dayKey: string; medication: string; doseMg: number; site: string; notes?: string }) => {
    if (!userId) return;
    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'medication');
    if (!tracker) return;

    const result = await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'medication',
      occurredAt: now,
      dayKey: payload.dayKey,
      cycleLength: INJECTION_CYCLE_LENGTH,
      data: {
        entryType: 'health' as const,
        subType: 'injection' as const,
        payload: {
          medication: payload.medication,
          doseMg: payload.doseMg,
          site: payload.site,
          cycleLength: INJECTION_CYCLE_LENGTH,
          ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });

    await trackerRepository.update(tracker.id, {
      enabled: payload.medication !== 'none',
      config: {
        ...((tracker.config as Record<string, unknown>) ?? {}),
        selectedMedication: payload.medication,
      },
    });
  });

  const handleLogEffects = withClose(async (selectedEffects: { effect: string; severity?: number }[], notes: string) => {
    if (!userId) return;
    if (!activeCycleDay) return;
    if (selectedEffects.length === 0 && !notes.trim()) return;

    const now = Date.now();
    const parentEvent = await eventRepository.getById(activeCycleDay.injectionEventId);
    if (!parentEvent) return;

    await eventRepository.create({
      userId,
      trackerId: parentEvent.trackerId,
      trackerType: parentEvent.trackerType,
      occurredAt: now,
      dayKey: activeCycleDay.dayKey,
      parentEventId: activeCycleDay.injectionEventId,
      cycleDay: activeCycleDay.cycleDay,
      cycleLength: activeCycleDay.cycleLength,
      data: {
        entryType: 'health' as const,
        subType: 'injection_day_effects' as const,
        payload: {
          sideEffects: selectedEffects,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleLogMeasurements = withClose(async (payload: { dayKey: string; values: Record<string, number>; note?: string }) => {
    if (!userId) return;
    if (Object.keys(payload.values).length === 0) return;

    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'measurement');
    if (!tracker) return;

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'measurement',
      occurredAt: now,
      dayKey: payload.dayKey,
      data: {
        entryType: 'measurements' as const,
        ...payload.values,
        ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleCreateHealthMeasurement = withClose(async (payload: { type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, number>; note?: string }) => {
    if (!userId) return;

    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'measurement');
    if (!tracker) return;

    const dayKey = toDayKey(new Date(payload.occurredAt));

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'measurement',
      occurredAt: payload.occurredAt,
      dayKey,
      data: {
        entryType: 'health' as const,
        subType: 'measurement' as const,
        payload: {
          type: payload.type,
          values: payload.values,
          unit: payload.type === 'blood_pressure' ? 'mmHg' : 'mg/dL',
          ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const showSetup = !setup?.isConfigured;
  const showDashboardLoading = !showSetup && dashboard === undefined;
  const showDashboardEmpty = !showSetup && dashboard === null;
  const showEffectsNoCycle = !showSetup && hasMedicationTracking && activeAction === 'effects' && !activeCycleDay;
  const showEffectsEditor = !showSetup && activeAction === 'effects' && Boolean(activeCycleDay);

  return {
    isLoading: !setup,
    setup,
    dashboard,
    hasMedicationTracking,
    activeCycleDay,
    medications,
    sideEffects,
    activeAction,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
    showEffectsNoCycle,
    showEffectsEditor,
    setActiveAction,
    closeAction,
    handleLogWeight,
    handleLogInjection,
    handleLogEffects,
    handleLogMeasurements,
    handleCreateHealthMeasurement,
  };
}
