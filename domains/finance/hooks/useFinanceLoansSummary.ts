import { useCallback, useEffect, useState } from 'react';

import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useCurrentUserId } from '@/lib/auth';
import { loanRepository } from '@/lib/repositories';
import { nthInstallmentDayKey } from '@/lib/repositories/finance/loanMath';
import type { Loan } from '@/lib/types/finance';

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

function computeYearlyProjection(loans: Loan[], year: number): YearlyLoansSummary {
  const byMonth: Record<string, number> = {};
  let yearTotal = 0;

  for (const loan of loans) {
    for (let k = 1; k <= loan.termMonths; k++) {
      const dayKey = nthInstallmentDayKey(loan.firstInstallmentDayKey, k, loan.paymentDay, loan.weekendRule);
      if (dayKey.startsWith(String(year))) {
        const amount = k === 1 ? loan.firstInstallment : loan.currentInstallment;
        const month = dayKey.slice(0, 7);
        byMonth[month] = (byMonth[month] ?? 0) + amount;
        yearTotal += amount;
      } else if (dayKey > `${year}-12-31`) {
        break;
      }
    }
  }

  return { byMonth, yearTotal };
}

/**
 * Reads loans from the local repository and computes the year-aware
 * projection consumed by the Year Budget Grid View's "Préstamos extra"
 * summary row.
 */
export function useFinanceLoansSummary(
  yearArg?: number,
): UseFinanceLoansSummaryResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_loans', 'finance_loan_rate_periods', 'finance_loan_amortization_events', 'share_grants']);
  const [loans, setLoans] = useState<YearlyLoansSummary | undefined>(undefined);

  const year = yearArg ?? defaultYear();

  const load = useCallback(async () => {
    if (!userId) return;
    const allLoans = await loanRepository.list(userId);
    setLoans(computeYearlyProjection(allLoans, year));
  }, [userId, year]);

  useEffect(() => {
    setLoans(undefined);
    load();
  }, [load, writeCount]);

  return {
    isLoading: loans === undefined,
    loans,
    year,
  };
}
