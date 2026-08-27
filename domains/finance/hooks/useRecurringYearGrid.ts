import { useEffect, useState, useCallback } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { recurringRepository } from '@/lib/repositories';

export type RecurringYearGrid = {
  byCategoryMonth: Record<string, Record<string, number>>;
  yearTotalByCategory: Record<string, number>;
};

export type UseRecurringYearGridResult = {
  isLoading: boolean;
  recurring: RecurringYearGrid | undefined;
  year: number;
};

function defaultYear(): number {
  return new Date().getFullYear();
}

export function useRecurringYearGrid(yearArg?: number): UseRecurringYearGridResult {
  const year = yearArg ?? defaultYear();
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_recurring', 'share_grants']);
  const [recurring, setRecurring] = useState<RecurringYearGrid | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    const result = await recurringRepository.getYearProjection(userId, year);
    setRecurring(result);
  }, [userId, year]);

  useEffect(() => {
    setRecurring(undefined);
    load();
  }, [load, refreshKey, writeCount]);

  return {
    isLoading: recurring === undefined,
    recurring,
    year,
  };
}
