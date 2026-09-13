import type { HealthEvent, HealthTracker } from '@/lib/types/health';

/**
 * Pure, view-ready projection of the steps tracker's stored goal history and
 * actual steps.
 *
 * A read-only projection: every goal change is one stored
 * `monthlyGoals` entry (month + value + `updatedAt`) and every step point is
 * one stored `health_events` value (`trackerType: 'steps'`). No smoothing,
 * sampling, interpolation, or derived statistics. The goal is a step function
 * (each value held from its `updatedAt` until the next change) and the steps
 * are their raw values in `occurredAt` order, so nothing is invented.
 */

export interface GoalChange {
  monthKey: string;
  goal: number;
  updatedAt: number | null;
}

export interface StepsPoint {
  occurredAt: number;
  dayKey: string;
  value: number;
}

export interface StepsGoalHistory {
  hasTracker: boolean;
  defaultDailyGoal: number | null;
  goalChanges: GoalChange[];
  steps: StepsPoint[];
}

const EMPTY: StepsGoalHistory = {
  hasTracker: false,
  defaultDailyGoal: null,
  goalChanges: [],
  steps: [],
};

function monthlyGoalsFrom(
  config: HealthTracker['config'],
): Record<string, { goal: number; updatedAt?: number }> | undefined {
  const raw = config?.monthlyGoals;
  return raw && typeof raw === 'object'
    ? (raw as Record<string, { goal: number; updatedAt?: number }>)
    : undefined;
}

function defaultDailyGoalFrom(config: HealthTracker['config']): number | null {
  const candidates = [config?.defaultDailyGoalSteps, config?.goalDaily, config?.monthlyGoalDailySteps];
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function stepsFrom(events: HealthEvent[]): StepsPoint[] {
  const points: StepsPoint[] = [];
  for (const event of events) {
    if (event.trackerType !== 'steps') continue;
    const data = (event.data ?? {}) as unknown as Record<string, unknown>;
    const value = typeof data.steps === 'number' && Number.isFinite(data.steps) ? data.steps : undefined;
    if (value !== undefined) points.push({ occurredAt: event.occurredAt, dayKey: event.dayKey, value });
  }
  return points.sort((a, b) => a.occurredAt - b.occurredAt);
}

export function buildStepsGoalHistory(tracker: HealthTracker | null, events: HealthEvent[]): StepsGoalHistory {
  if (!tracker) return EMPTY;

  const goalChanges: GoalChange[] = Object.entries(monthlyGoalsFrom(tracker.config) ?? {})
    .filter(([, entry]) => entry && typeof entry.goal === 'number')
    .map(([monthKey, entry]) => ({
      monthKey,
      goal: entry.goal as number,
      updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : null,
    }))
    .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0) || a.monthKey.localeCompare(b.monthKey));

  return {
    hasTracker: true,
    defaultDailyGoal: defaultDailyGoalFrom(tracker.config),
    goalChanges,
    steps: stepsFrom(events),
  };
}
