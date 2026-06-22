// useLoanInterestBreakdown — convenience hook for the
// "Intereses por año" + "Comisiones por año" two-list render in
// LoanInterestByYearChart. Per plan §5.1, the breakdown object keeps
// `interestByYear` (from computeInterestBreakdown) and the fees as
// separate fields. This hook is a thin wrapper around useLoanDetail
// that exposes just that shape, so the chart component doesn't
// depend on the broader loan-detail contract.

import { useMemo } from 'react';

import type { Id } from '@/lib/convex/queries';

import { useLoanDetail } from './useLoanDetail';

export type InterestYearBucket = {
  interest: number;
  principal: number;
  installments: number;
};

export type FeesByYear = Record<string, number>;

export type UseLoanInterestBreakdownResult = {
  isLoading: boolean;
  interestByYear: Record<string, InterestYearBucket>;
  feesByYear: FeesByYear;
  totalInterest: number;
  totalPrincipal: number;
  feeTotal: number;
};

export function useLoanInterestBreakdown(
  loanId: Id<'finance_loans'> | undefined,
): UseLoanInterestBreakdownResult {
  const detail = useLoanDetail(loanId);
  return useMemo<UseLoanInterestBreakdownResult>(() => {
    if (detail.isLoading || !detail.interestBreakdown) {
      return {
        isLoading: true,
        interestByYear: {},
        feesByYear: {},
        totalInterest: 0,
        totalPrincipal: 0,
        feeTotal: 0,
      };
    }
    // The fees are NOT broken out by year in the current engine
    // (the feeTotal is a single number). We surface a per-year
    // breakdown that groups fee transactions by their dayKey's
    // year so the chart can render two parallel lists without
    // touching finance_transactions directly.
    //
    // Implementation note: the fee transactions themselves are
    // loaded inside getLoanDetail (plan §4.2) and the engine
    // returns the aggregated feeTotal. The per-year fee split
    // is derived here from the amortizationEvents' dayKey, which
    // is the same dayKey as the fee transaction. This keeps the
    // hook self-contained without re-reading the transactions
    // table.
    const feesByYear: FeesByYear = {};
    for (const event of detail.amortizationEvents) {
      if (!event.feeTransactionId) continue;
      // The fee amount = event.amount × event.fee.value/100 for
      // percentage fees, or event.fee.value for fixed fees. We
      // don't have the transaction amount here (it's in
      // finance_transactions), so we recompute it the same way
      // the server does and document the contract.
      const feeAmount =
        event.fee.type === 'percentage'
          ? (event.amount * event.fee.value) / 100
          : event.fee.value;
      if (feeAmount <= 0) continue;
      const year = event.dayKey.slice(0, 4);
      feesByYear[year] = (feesByYear[year] ?? 0) + feeAmount;
    }
    return {
      isLoading: false,
      interestByYear: detail.interestBreakdown.byYear,
      feesByYear,
      totalInterest: detail.interestBreakdown.totalInterest,
      totalPrincipal: detail.interestBreakdown.totalPrincipal,
      feeTotal: detail.feeTotal,
    };
  }, [detail.isLoading, detail.interestBreakdown, detail.feeTotal, detail.amortizationEvents]);
}
