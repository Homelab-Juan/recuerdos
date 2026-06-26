import { useMemo } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import { useFinanceScope } from './useFinanceScope';

// Type definitions mirror the Convex `getBudgetTreeForYear` response
// shape in `convex/finance/budgetTree.ts`. Mirrors the pattern used
// by `useBudgetTree` (single-month sibling).

export type BudgetYearGrid = {
  year: number;
  today: string;
  /** The 12 month keys of the year, in chronological order. */
  months: string[];
  /** Per-month tree, keyed by monthKey. */
  byMonth: Record<string, import('./useBudgetTree').BudgetTree>;
};

export type UseBudgetYearGridResult = {
  isLoading: boolean;
  grid: BudgetYearGrid | undefined;
  year: number;
};

function defaultYear(): number {
  return new Date().getFullYear();
}

/**
 * Subscribes to the year-shaped budget engine.
 *
 * Returns a `BudgetYearGrid` containing the pre-computed trees
 * for all 12 months of `year`. Each tree is the same shape as
 * `useBudgetTree(monthKey)` would return, so the year-grid
 * view can read a single month's slice without re-querying.
 *
 * Compared to calling `useBudgetTree` 12 times in the parent,
 * this is one subscription, one cache entry, and one set of
 * table scans on the server.
 *
 * Web and tablet only — mobile callers should not use this
 * hook. The PresupuestoScreen hides the year-view toggle on
 * mobile breakpoints.
 */
export function useBudgetYearGrid(yearArg?: number): UseBudgetYearGridResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const year = yearArg ?? defaultYear();

  const grid = useCachedQuery(api['finance/budgetTree'].getBudgetTreeForYear, {
    year,
    ...scopeQueryParams,
  }) as BudgetYearGrid | undefined;

  return {
    isLoading: grid === undefined,
    grid,
    year,
  };
}
