import { describe, expect, it } from 'vitest';
import type { HealthEvent, HealthTracker } from '@/lib/types/health';
import type { UserId } from '@/lib/types/branded';
import { buildStepsGoalHistory } from './stepsGoalHistory';

function tracker(config: HealthTracker['config']): HealthTracker {
  return {
    id: 'tracker-steps',
    userId: 'user-1' as UserId,
    type: 'steps',
    name: 'Steps',
    enabled: true,
    sortOrder: 0,
    config,
    createdAt: 0,
    updatedAt: 0,
  };
}

function stepsEvent(id: string, steps: number, occurredAt: number, dayKey: string): HealthEvent {
  return {
    id,
    userId: 'user-1' as UserId,
    trackerId: 'tracker-steps',
    trackerType: 'steps',
    occurredAt,
    dayKey,
    data: { entryType: 'steps', steps },
    createdAt: occurredAt,
    updatedAt: occurredAt,
  };
}

function weightEvent(occurredAt: number, dayKey: string): HealthEvent {
  return {
    id: 'weight-1',
    userId: 'user-1' as UserId,
    trackerId: 'tracker-weight',
    trackerType: 'weight',
    occurredAt,
    dayKey,
    data: { entryType: 'weight', weight: 95 },
    createdAt: occurredAt,
    updatedAt: occurredAt,
  };
}

describe('buildStepsGoalHistory', () => {
  it('returns the empty projection when there is no steps tracker', () => {
    expect(buildStepsGoalHistory(null, [stepsEvent('s1', 5000, 100, '2026-04-01')])).toEqual({
      hasTracker: false,
      defaultDailyGoal: null,
      goalChanges: [],
      steps: [],
    });
  });

  it('projects stored goal changes exactly (month + value + timestamp), in updatedAt order', () => {
    const history = buildStepsGoalHistory(
      tracker({
        defaultDailyGoalSteps: 10000,
        monthlyGoals: {
          '2026-06': { goal: 7000, updatedAt: 1748736000000 },
          '2026-05': { goal: 6000, updatedAt: 1746057600000 },
        },
      }),
      [],
    );

    expect(history.hasTracker).toBe(true);
    expect(history.defaultDailyGoal).toBe(10000);
    expect(history.goalChanges).toEqual([
      { monthKey: '2026-05', goal: 6000, updatedAt: 1746057600000 },
      { monthKey: '2026-06', goal: 7000, updatedAt: 1748736000000 },
    ]);
    expect(history.steps).toEqual([]);
  });

  it('reads steps events as raw values in occurredAt order, dropping malformed samples and non-steps rows', () => {
    const history = buildStepsGoalHistory(
      tracker({ defaultDailyGoalSteps: 10000, monthlyGoals: {} }),
      [
        stepsEvent('s2', 10386, 200, '2026-04-02'),
        {
          id: 'bad',
          userId: 'user-1' as UserId,
          trackerId: 'tracker-steps',
          trackerType: 'steps',
          occurredAt: 150,
          dayKey: '2026-04-01',
          data: { entryType: 'steps', steps: Number.NaN },
          createdAt: 150,
          updatedAt: 150,
        },
        stepsEvent('s1', 2197, 100, '2026-04-01'),
        weightEvent(120, '2026-04-01'),
      ],
    );

    expect(history.steps.map((point) => point.value)).toEqual([2197, 10386]);
  });

  it('keeps a goal that has no timestamp and resolves the default from the legacy config keys', () => {
    const history = buildStepsGoalHistory(
      tracker({ goalDaily: 8000, monthlyGoals: { '2026-07': { goal: 9000 } } }),
      [],
    );

    expect(history.defaultDailyGoal).toBe(8000);
    expect(history.goalChanges).toEqual([{ monthKey: '2026-07', goal: 9000, updatedAt: null }]);
    expect(history.steps).toEqual([]);
  });

  it('falls back through the legacy goal keys and returns null when none exist', () => {
    expect(buildStepsGoalHistory(tracker({ goalDaily: 2400 }), []).defaultDailyGoal).toBe(2400);
    expect(buildStepsGoalHistory(tracker({ monthlyGoalDailySteps: 3000 }), []).defaultDailyGoal).toBe(3000);
    expect(buildStepsGoalHistory(tracker({}), []).defaultDailyGoal).toBeNull();
  });
});
