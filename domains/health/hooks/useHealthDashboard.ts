import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { dayKeyToDate, toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import type { HealthEvent } from '@/lib/types/health';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';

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

export function useHealthDashboard() {
  const userId = useCurrentUserId();
  const todayKey = toDayKey(new Date());
  const { refreshKey, writeCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const load = useCallback(async () => {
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
    return { setup: setupState, dashboard: buildDashboard(setupState, trackers, dashboardData.todayEvents, todayKey, weightHistory) };
  }, [userId, todayKey]);
  const runtimeKey = userId
    ? `user:${userId}:health.dashboard:v1:day=${todayKey}`
    : `health.dashboard:anonymous:v1:day=${todayKey}`;
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const snapshot = useQueryRuntime<{ setup: SetupState; dashboard: DashboardData } | null>(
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

  const hasMedicationTracking = setup?.medication !== 'none';

  const showSetup = !setup?.isConfigured;
  const showDashboardLoading = !showSetup && dashboard === undefined;
  const showDashboardEmpty = !showSetup && dashboard === null;
  const refetch = useCallback(async () => {
    await queryRuntime.fetch(runtimeKey, load, runtimeOptions);
  }, [load, runtimeKey, runtimeOptions]);

  return {
    isLoading: snapshot === undefined || (snapshot.data === undefined && snapshot.isRefreshing),
    isRefreshing: snapshot?.data !== undefined && snapshot.isRefreshing,
    error: snapshot?.error,
    refetch,
    setup,
    dashboard,
    hasMedicationTracking,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
  };
}
