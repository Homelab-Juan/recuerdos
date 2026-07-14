import { useMemo } from 'react';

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
  loanId: string | undefined,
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
    const feesByYear: FeesByYear = {};
    for (const event of detail.amortizationEvents) {
      if (!event.feeTransactionId) continue;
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
