import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { dayKeyToDate, toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import type { HealthEvent } from '@/lib/types/health';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import type { HealthQuickAction } from '../types/health.types';
import { warnIfDuplicateTrackers } from '../devLog';

const DEFAULT_MEDICATIONS = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
  'none',
] as const;

type MedicationOption = (typeof DEFAULT_MEDICATIONS)[number];

const INJECTION_CYCLE_LENGTH = 7;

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

function isInjectionEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'health' && data.subType === 'injection';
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
  recentEntries: {
    eventId: string;
    dayKey: string;
    occurredAt: number;
    labelKey: string;
    value?: number;
    unitKey?: string;
  }[];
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

  const recentEntries = todayEvents
    .filter((e) => {
      if (hasMedicationTracking) return true;
      return e.trackerType !== 'medication';
    })
    .sort((a, b) => b.occurredAt - a.occurredAt)
    .slice(0, 10)
    .map((e) => {
      const data = dataAsRecord(e.data);
      const payload = (data.payload as Record<string, unknown>) ?? {};
      if (e.trackerType === 'weight' && data.entryType === 'weight' && typeof data.weight === 'number') {
        return { eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_weight_logged', value: data.weight, unitKey: 'common.unit_kg' };
      }
      if (e.trackerType === 'steps' && data.entryType === 'steps' && typeof data.steps === 'number') {
        return { eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_logged', value: Math.round(data.steps), unitKey: 'health.steps_unit_label' };
      }
      if (e.trackerType === 'medication' && data.entryType === 'health' && data.subType === 'injection') {
        return {
          eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_injection_logged',
          value: typeof payload.doseMg === 'number' ? payload.doseMg : undefined,
          unitKey: 'common.unit_mg',
        };
      }
      if (e.trackerType === 'medication' && data.entryType === 'health' && data.subType === 'injection_day_effects') {
        const sideEffects = Array.isArray(payload.sideEffects) ? (payload.sideEffects as unknown[]).length : 0;
        return { eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_side_effects', value: sideEffects, unitKey: 'health.side_effects' };
      }
      if (e.trackerType === 'measurement' && data.entryType === 'measurements') {
        const fieldCount = Object.keys(data).filter((key) => key !== 'entryType' && key !== 'note').length;
        return { eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_measurements_logged', value: fieldCount, unitKey: 'health.history_tab_measurements' };
      }
      return { eventId: e.id, dayKey: e.dayKey, occurredAt: e.occurredAt, labelKey: 'dashboard.entry_logged' };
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
    recentEntries,
  };
}

export interface HealthHomeData {
  setup: SetupState;
  dashboard: DashboardData;
  /** Enabled trackers, sortOrder — the home sidebar/chips (plan §2.4). */
  trackers: import('@/lib/types/health').HealthTracker[];
}

/**
 * Health home: the single query-hook for the health tab — enabled trackers,
 * setup, today's dashboard projection (queryRuntime + `useSwipeableTab`,
 * narrow `health_trackers`/`health_events` scopes, never a full-screen
 * refetch on a single entry write) — plus the quick-add form/mutation
 * context (picker state + entry saves) folded in from the old
 * `useHealthQuickActions`.
 */
export function useHealthHome() {
  const userId = useCurrentUserId();
  const todayKey = toDayKey(new Date());
  const { refreshKey, writeCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const load = useCallback(async (): Promise<HealthHomeData | null> => {
    if (!userId) return null;
    const [trackers, dashboardData, weightTrackers] = await Promise.all([
      trackerRepository.list(userId, { enabled: true }),
      trackerRepository.getDashboardData(userId, todayKey),
      trackerRepository.list(userId, { type: 'weight' }),
    ]);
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
      }).filter((x): x is { dayKey: string; weight: number } => x !== null).reverse();
      if (allWeightEvents.length > 0) latestWeightEvent = allWeightEvents[0];
    }
    const setupState = deriveSetupState(trackers, latestWeightEvent);
    const homeTrackers = [...dashboardData.trackers].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    return { setup: setupState, dashboard: buildDashboard(setupState, trackers, dashboardData.todayEvents, todayKey, weightHistory), trackers: homeTrackers };
  }, [userId, todayKey]);
  const runtimeKey = userId
    ? `user:${userId}:health.dashboard:v1:day=${todayKey}`
    : `health.dashboard:anonymous:v1:day=${todayKey}`;
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const snapshot = useQueryRuntime<HealthHomeData | null>(
    runtimeKey,
    load,
    runtimeOptions,
  );
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: runtimeKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [refreshKey, runtimeKey, writeCount]);

  const setup = snapshot?.data?.setup;
  const dashboard = snapshot?.data?.dashboard;
  const trackers = snapshot?.data?.trackers ?? [];

  const hasMedicationTracking = setup?.medication !== 'none';

  const showSetup = !setup?.isConfigured;
  const showDashboardLoading = !showSetup && dashboard === undefined;
  const showDashboardEmpty = !showSetup && dashboard === null;
  const refetch = useCallback(async () => {
    await queryRuntime.fetch(runtimeKey, load, runtimeOptions);
  }, [load, runtimeKey, runtimeOptions]);

  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);
  const [activeCycleDay, setActiveCycleDay] = useState<{
    injectionEventId: string;
    cycleDay: number;
    cycleLength: number;
    dayKey: string;
    existingEffects: { effect: string; severity?: number }[];
    existingNotes: string;
  } | null>(null);

  const closeAction = useCallback(() => {
    setActiveAction(null);
    setActiveCycleDay(null);
  }, []);

  /**
   * Picker context for `HealthQuickActionsFab` (proposal
   * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, option B1a).
   *
   * The FAB keeps its picker UI state locally; the two
   * `trackerRepository.list` reads live here — next to the hook's other
   * tracker reads — so the component holds no persistence logic.
   */
  const loadPickerContext = useCallback(async (): Promise<{
    showInjectionActions: boolean;
    measurementFields: string[];
  } | null> => {
    if (!userId) return null;
    const [medTrackers, measTrackers] = await Promise.all([
      trackerRepository.list(userId, { type: 'medication' }),
      trackerRepository.list(userId, { type: 'measurement' }),
    ]);
    warnIfDuplicateTrackers(medTrackers, 'medication', 'useHealthHome.loadPickerContext');
    warnIfDuplicateTrackers(measTrackers, 'measurement', 'useHealthHome.loadPickerContext');
    const medTracker = medTrackers[0];
    const showInjectionActions = medTracker
      ? ((medTracker.config as Record<string, unknown> ?? {}).selectedMedication !== 'none')
      : false;

    const measTracker = measTrackers[0];
    let measurementFields: string[] = [];
    if (measTracker) {
      const config = (measTracker.config as Record<string, unknown>) ?? {};
      const raw = Array.isArray(config.fields) ? config.fields : [];
      measurementFields = raw.filter((f): f is string => typeof f === 'string');
    }
    return { showInjectionActions, measurementFields };
  }, [userId]);

  const withClose = useCallback(<T extends (...args: never[]) => Promise<unknown>>(fn: T): T => {
    return (async (...args: Parameters<T>) => {
      try {
        return await fn(...args);
      } finally {
        setActiveAction(null);
        setActiveCycleDay(null);
      }
    }) as T;
  }, []);

  const loadActiveCycleDay = useCallback(async () => {
    if (!userId) return null;
    const medicationTrackers = await trackerRepository.list(userId, { type: 'medication' });
    warnIfDuplicateTrackers(medicationTrackers, 'medication', 'useHealthHome.loadActiveCycleDay');
    const medicationTracker = medicationTrackers[0];
    if (!medicationTracker) return null;

    const events = await eventRepository.listByTracker(userId, medicationTracker.id, { limit: 10 });
    const injectionEvents = events.filter(isInjectionEvent);
    const latestInjection = injectionEvents[0];
    if (!latestInjection) return null;

    const todayKey = toDayKey(new Date());
    const elapsed = Math.max(0, Math.round(
      (new Date(todayKey + 'T00:00:00Z').getTime() - new Date(latestInjection.dayKey + 'T00:00:00Z').getTime())
      / (1000 * 60 * 60 * 24)
    )) + 1;

    const cycleLength = typeof latestInjection.cycleLength === 'number' && latestInjection.cycleLength > 0
      ? latestInjection.cycleLength
      : INJECTION_CYCLE_LENGTH;
    const currentCycleDay = Math.min(elapsed, cycleLength);

    if (currentCycleDay < 1 || currentCycleDay > cycleLength) return null;

    return {
      injectionEventId: latestInjection.id,
      cycleDay: currentCycleDay,
      cycleLength,
      dayKey: todayKey,
      existingEffects: [] as { effect: string; severity?: number }[],
      existingNotes: '',
    };
  }, [userId]);

  const handleEffectsPress = useCallback(async () => {
    const cycle = await loadActiveCycleDay();
    if (!cycle) {
      setActiveAction('effects');
      return;
    }
    setActiveCycleDay(cycle);
    setActiveAction('effects');
  }, [loadActiveCycleDay]);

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

    await eventRepository.create({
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

    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'measurement');
    if (!tracker) return;

    const now = Date.now();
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

  return {
    isLoading: snapshot === undefined || (snapshot.data === undefined && snapshot.isRefreshing),
    isRefreshing: snapshot?.data !== undefined && snapshot.isRefreshing,
    error: snapshot?.error,
    refetch,
    setup,
    dashboard,
    trackers,
    hasMedicationTracking,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
    activeAction,
    activeCycleDay,
    setActiveAction,
    closeAction,
    loadPickerContext,
    handleEffectsPress,
    handleLogWeight,
    handleLogInjection,
    handleLogEffects,
    handleLogMeasurements,
    handleCreateHealthMeasurement,
  };
}
