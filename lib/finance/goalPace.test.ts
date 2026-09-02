import { describe, expect, it } from 'vitest';
import { planMonthlyContribution as localPlan } from './goalPace';
import { planMonthlyContribution as convexPlan } from '@/convex/finance/goalMath';

describe('goal pace local/Convex equivalence', () => {
  it.each([
    [{ targetAmount: 1500, startDayKey: '2026-01-01', estimatedGoalDayKey: '2027-01-01' }, 300],
    [{ targetAmount: 1000, startDayKey: '2026-02-15', estimatedGoalDayKey: '2026-12-31', userMonthlyPace: 75 }, 200],
    [{ targetAmount: 1000, startDayKey: '2026-01-01' }, 0],
  ])('returns identical computations for %j', (goal, saved) => {
    const today = new Date('2026-06-01T00:00:00Z');
    expect(convexPlan(goal, saved, today)).toEqual(localPlan(goal, saved, today));
  });
});
