import { useMemo } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import { useFinanceScope } from './useFinanceScope';

export type RecurringYearGrid = {
  /**
   * Per-(categoryId, monthKey) projected recurring amount.
   * A category only appears here if at least one month has a
   * non-zero projection. The amount is the same sign as the
   * underlying recurring (positive for income, positive for
   * expense — the grid view treats both as absolute values
   * and the cell color carries the sign).
   */
  byCategoryMonth: Record<string, Record<string, number>>;
  /** Sum of byCategoryMonth values per categoryId, for the year. */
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

/**
 * Subscribes to the year-shaped recurring projection.
 *
 * The grid view renders the muted sub-line under each cell
 * ("r: X €") from this hook's data. The amounts are
 * computed server-side by the engine's existing
 * `expectedOccurrencesInMonth` kernel — the client only
 * renders.
 *
 * Web and tablet only — same scope as the year grid view.
 */
export function useRecurringYearGrid(yearArg?: number): UseRecurringYearGridResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const year = yearArg ?? defaultYear();

  const recurring = useCachedQuery(
    api['finance/recurring'].getRecurringYearProjection,
    { year, ...scopeQueryParams },
  ) as RecurringYearGrid | undefined;

  return {
    isLoading: recurring === undefined,
    recurring,
    year,
  };
}
