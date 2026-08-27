import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { goalRepository } from '@/lib/repositories';

import type { FinanceGoal } from '@/lib/types/finance';

export type FinanceGoalProgress = {
  goal?: FinanceGoal;
  currentValue: number;
  targetValue: number;
  remainingValue: number;
  percentComplete: number;
  daysRemaining: number;
};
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

  const targetValue = goal.targetAmount;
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
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_goals']);
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const [goals, setGoals] = useState<FinanceGoal[] | undefined>(undefined);

  const load = useCallback(async () => {
    if (!enabled || !userId) {
      setGoals([]);
      return;
    }
    const data = await goalRepository.list(userId);
    setGoals(data);
  }, [enabled, userId]);

  useEffect(() => {
    setGoals(undefined);
    load();
  }, [load, writeCount]);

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
