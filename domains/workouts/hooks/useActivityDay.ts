import { useCurrentUserId } from '@/lib/auth';
import { eventRepository, trackerRepository, workoutRepository } from '@/lib/repositories';
import type { HealthEvent, HealthTracker } from '@/lib/types/health';
import { useSwipeableTab } from '@/shared/ui/components';
import { useCallback, useMemo, useState } from 'react';
import type { Workout } from '@/lib/types/fitness';
import { useStaleWhileRevalidate } from '@/shared/hooks';

export interface StepsHistoryEntry {
  dayKey: string;
  steps: number;
}

export interface HealthSetup {
  goalForMonth?: number;
  defaultDailyGoalSteps?: number;
  isConfigured?: boolean;
}

export interface StepsDashboard {
  todaySteps: number;
  remainingDays: number;
  currentAverageDailySteps: number;
  monthlyGoalDailySteps?: number;
  requiredDailySteps: number;
  remainingSteps: number;
  stepsHistory: StepsHistoryEntry[];
}

function monthKeyFromDayKey(dayKey: string): string {
  return dayKey.substring(0, 7);
}

function getMonthBounds(dayKey: string): { start: string; end: string; daysInMonth: number; daysPassed: number } {
  const [year, month] = dayKey.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const today = new Date();
  const isCurrentMonth = today.getUTCFullYear() === year && today.getUTCMonth() + 1 === month;
  const daysPassed = isCurrentMonth ? today.getUTCDate() : daysInMonth;
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
    daysPassed,
  };
}

function normalizeLegacyStepsConfig(config: Record<string, unknown> = {}): {
  defaultDailyGoalSteps?: number;
  monthlyGoals?: Record<string, { goal: number; updatedAt?: number }>;
} {
  const defaultDailyGoalSteps =
    typeof config.defaultDailyGoalSteps === 'number'
      ? config.defaultDailyGoalSteps
      : typeof config.goalDaily === 'number'
        ? config.goalDaily
        : typeof config.monthlyGoalDailySteps === 'number'
          ? config.monthlyGoalDailySteps
          : undefined;

  const monthlyGoals =
    config.monthlyGoals && typeof config.monthlyGoals === 'object'
      ? (config.monthlyGoals as Record<string, { goal: number; updatedAt?: number }>)
      : undefined;

  return { defaultDailyGoalSteps, monthlyGoals };
}

function resolveMonthlyGoal(
  config: ReturnType<typeof normalizeLegacyStepsConfig>,
  monthKey: string,
): number | undefined {
  const override = config.monthlyGoals?.[monthKey];
  if (override && typeof override.goal === 'number' && override.goal > 0) {
    return override.goal;
  }
  return config.defaultDailyGoalSteps;
}

function eventToSteps(event: HealthEvent): StepsHistoryEntry | null {
  if (event.data.entryType !== 'steps') return null;
  const steps = (event.data as { steps?: number }).steps;
  if (typeof steps !== 'number') return null;
  return { dayKey: event.dayKey, steps: Math.round(steps) };
}

function buildStepsHistory(events: HealthEvent[]): StepsHistoryEntry[] {
  const byDay = new Map<string, { dayKey: string; steps: number; occurredAt: number }>();
  for (const event of events) {
    const entry = eventToSteps(event);
    if (!entry) continue;
    const existing = byDay.get(entry.dayKey);
    if (!existing || event.occurredAt > existing.occurredAt) {
      byDay.set(entry.dayKey, { ...entry, occurredAt: event.occurredAt });
    }
  }
  return Array.from(byDay.values())
    .map(({ dayKey, steps }) => ({ dayKey, steps }))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey));
}

function computeStepsDashboard(
  history: StepsHistoryEntry[],
  tracker: HealthTracker | undefined,
  selectedDayKey: string,
): StepsDashboard | undefined {
  if (!tracker) return undefined;

  const config = normalizeLegacyStepsConfig(tracker.config);
  const monthKey = monthKeyFromDayKey(selectedDayKey);
  const monthlyGoalDailySteps = resolveMonthlyGoal(config, monthKey);

  const { daysInMonth, daysPassed } = getMonthBounds(selectedDayKey);

  const monthEntries = history.filter((e) => e.dayKey.startsWith(monthKey) && e.dayKey <= selectedDayKey);
  const totalStepsSoFar = monthEntries.reduce((sum, e) => sum + e.steps, 0);
  const todayEntry = history.find((e) => e.dayKey === selectedDayKey);
  const todaySteps = todayEntry?.steps ?? 0;

  const remainingDays = Math.max(1, daysInMonth - daysPassed + 1);
  const currentAverageDailySteps = daysPassed > 0 ? totalStepsSoFar / daysPassed : 0;

  let targetTotalSteps: number | undefined;
  let remainingSteps = 0;
  let requiredDailySteps = 0;
  if (monthlyGoalDailySteps !== undefined) {
    targetTotalSteps = monthlyGoalDailySteps * daysInMonth;
    remainingSteps = Math.max(0, targetTotalSteps - totalStepsSoFar);
    requiredDailySteps = Math.max(0, remainingSteps / remainingDays);
  }

  return {
    todaySteps,
    remainingDays,
    currentAverageDailySteps,
    monthlyGoalDailySteps,
    requiredDailySteps,
    remainingSteps,
    stepsHistory: history,
  };
}

export function useActivityDay(selectedDayKey: string, limit = 90, _historyDays = 90) {
  const userId = useCurrentUserId();
  const { refreshKey: fitnessRefreshKey, writeCount: fitnessWriteCount } = useSwipeableTab(['fitness_workouts']);
  const { refreshKey: healthRefreshKey, writeCount: healthWriteCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const monthKey = selectedDayKey.substring(0, 7);

  const [stepsRefreshNonce, setStepsRefreshNonce] = useState(0);
  const workoutsQuery = useCallback(() => userId ? workoutRepository.listWorkouts(userId, { userId, limit }) : Promise.resolve<Workout[]>([]), [userId, limit]);
  const workoutsResult = useStaleWhileRevalidate(workoutsQuery, { enabled: Boolean(userId), resourceKey: userId, refreshKey: `${fitnessRefreshKey}:${fitnessWriteCount}` });
  const { data: ingestedWorkouts } = workoutsResult;
  const trackerQuery = useCallback(async () => {
    if (!userId) return { tracker: null as HealthTracker | null, events: [] as HealthEvent[] };
    const tracker = (await trackerRepository.list(userId, { type: 'steps' }))[0] ?? null;
    return { tracker, events: tracker ? await eventRepository.listByTracker(userId, tracker.id, { limit }) : [] };
  }, [userId, limit]);
  const stepsResult = useStaleWhileRevalidate(trackerQuery, { enabled: Boolean(userId), resourceKey: `${userId}:${limit}`, refreshKey: `${healthRefreshKey}:${healthWriteCount}:${stepsRefreshNonce}` });
  const { data: stepsData } = stepsResult;
  const stepsTracker = stepsData?.tracker;
  const stepsEvents = stepsData?.events;

  const refreshSteps = useCallback(() => setStepsRefreshNonce((n) => n + 1), []);

  const stepsHistory = useMemo(() => {
    if (!stepsEvents) return undefined;
    return buildStepsHistory(stepsEvents);
  }, [stepsEvents]);

  const healthSetup = useMemo<HealthSetup | undefined>(() => {
    if (stepsTracker === undefined) return undefined;
    const config = normalizeLegacyStepsConfig(stepsTracker?.config);
    return {
      goalForMonth: resolveMonthlyGoal(config, monthKey),
      defaultDailyGoalSteps: config.defaultDailyGoalSteps,
      isConfigured: stepsTracker !== null,
    };
  }, [stepsTracker, monthKey]);

  const stepsDashboard = useMemo<StepsDashboard | undefined>(() => {
    if (!stepsEvents || !stepsTracker) return undefined;
    return computeStepsDashboard(stepsHistory ?? [], stepsTracker, selectedDayKey);
  }, [stepsEvents, stepsHistory, stepsTracker, selectedDayKey]);

  return {
    ingestedWorkouts,
    stepsHistory,
    healthSetup,
    stepsDashboard,
    stepsTracker,
    refreshSteps,
    isLoading: workoutsResult.isLoading || stepsResult.isLoading,
    isRefreshing: workoutsResult.isRefreshing || stepsResult.isRefreshing,
    error: workoutsResult.error ?? stepsResult.error,
  };
}
