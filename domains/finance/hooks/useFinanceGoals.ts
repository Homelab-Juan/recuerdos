import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import type { FinanceGoal, FinanceGoalProgress } from '../types/finance.types';
import { useFinanceScope } from './useFinanceScope';

type FinanceGoalsQueryState = {
  status: 'idle' | 'loading' | 'success';
  data: FinanceGoal[];
  error: undefined;
};

function buildGoalProgress(goal: FinanceGoal | null | undefined, currentValue = 0): FinanceGoalProgress {
  if (!goal) {
    return {
      goal: undefined,
      currentValue,
      targetValue: 0,
      remainingValue: 0,
      percentComplete: 0,
      daysRemaining: 0,
    };
  }

  const targetValue = goal.targetValue;
  const remainingValue = Math.max(0, targetValue - currentValue);
  const percentComplete = targetValue > 0 ? (currentValue / targetValue) * 100 : 0;

  let daysRemaining = 0;
  if (goal.estimatedGoalDayKey) {
    const goalDate = new Date(`${goal.estimatedGoalDayKey}T00:00:00.000Z`);
    const diffMs = goalDate.getTime() - Date.now();
    daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }

  return {
    goal,
    currentValue,
    targetValue,
    remainingValue,
    percentComplete,
    daysRemaining,
  };
}

/**
 * useFinanceGoals
 *
 * Orchestration hook for finance goals.
 */
export function useFinanceGoals(enabled = true) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const goals = useCachedQuery(api.finance.goals.listGoals, enabled ? {} : 'skip');

  const result = useMemo<FinanceGoalsQueryState>(
    () => ({
      status: enabled ? (goals === undefined ? 'loading' : 'success') : 'idle',
      data: goals ?? [],
      error: undefined,
    }),
    [enabled, goals],
  );

  return {
    goals: result,
    scope: scopeQueryParams,
  };
}

/**
 * useFinanceGoalsProgress
 *
 * Calculate progress for a goal using the current value.
 */
export function useFinanceGoalsProgress(goal?: FinanceGoal | null, currentValue = 0) {
  return useMemo(() => buildGoalProgress(goal, currentValue), [currentValue, goal]);
}
