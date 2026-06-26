import { useMemo } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import { useFinanceScope } from './useFinanceScope';

export type YearlyLoansSummary = {
  /** Per-month sum of loan payments for every active loan. */
  byMonth: Record<string, number>;
  /** Year-aware total (loans that ended mid-year don't overcount). */
  yearTotal: number;
};

export type UseFinanceLoansSummaryResult = {
  isLoading: boolean;
  loans: YearlyLoansSummary | undefined;
  year: number;
};

function defaultYear(): number {
  return new Date().getFullYear();
}

/**
 * Subscribes to the year-aware loan projection consumed by
 * the Year Budget Grid View's "Préstamos extra" summary
 * row. The server query (`getYearlyLoansProjection`) is
 * year-aware: each loan only contributes in the months
 * inside `[startDate, startDate + termMonths)`, so a loan
 * ending mid-year doesn't overcount the back half.
 *
 * Web and tablet only — same scope as the year grid view.
 */
export function useFinanceLoansSummary(
  yearArg?: number,
): UseFinanceLoansSummaryResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const year = yearArg ?? defaultYear();

  const loans = useCachedQuery(
    api['finance/loans'].getYearlyLoansProjection,
    { year, ...scopeQueryParams },
  ) as YearlyLoansSummary | undefined;

  return {
    isLoading: loans === undefined,
    loans,
    year,
  };
}
