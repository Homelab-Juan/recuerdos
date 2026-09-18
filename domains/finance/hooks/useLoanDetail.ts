import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useCallback, useEffect, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { loanRepository, categoryRepository } from '@/lib/repositories';
import { nthInstallmentDayKey } from '@/lib/repositories/finance/loanMath';
import type { Loan, LoanAmortizationEvent, LoanBalanceAdjustment, Category } from '@/lib/types/finance';

export type LoanRateType = 'fixed' | 'variable' | 'mixed';
export type AmortizationType = 'partial' | 'full';
export type AmortizationStrategy = 'reduce_installment' | 'reduce_term';

export type LoanDetail = Loan & {
  _id: string;
};

export type LoanTranche = { startDate: string; rate: number };

export type AmortizationEvent = LoanAmortizationEvent & {
  _id: string;
};

export type InterestYearBucket = {
  interest: number;
  principal: number;
  installments: number;
};

export type InterestBreakdown = {
  byYear: Record<string, InterestYearBucket>;
  totalInterest: number;
  totalPrincipal: number;
  remainingPrincipal: number;
};

export type LoanNotificationLite = {
  _id: string;
  kind: 'loan_rate_review' | 'loan_rate_overdue';
  dayKey: string;
  readAt?: number;
  dismissedAt?: number;
};

export type ReconciliationWarningLite = {
  dayKey: string;
  expected: number;
  actual: number;
};

export type LoanScheduleRow = {
  k: number;
  dayKey: string;
  amount: number;
  status: 'imported' | 'paid' | 'upcoming';
};

/**
 * Full installment schedule for the detail view. Adapts the pure
 * `nthInstallmentDayKey` schedule generator (loanMath) — same
 * semantics as `expectedPaymentsUpToNow` (prorated first cuota at
 * position 1 when `firstInstallmentDayKey !== startDate`), extended
 * beyond today so the whole ledger is visible. Import loans mark the
 * pre-import rows as `imported` (they were never recorded locally).
 */
function buildLoanSchedule(loan: Loan, today: string): LoanScheduleRow[] {
  const hasProrated = loan.firstInstallmentDayKey !== loan.startDate;
  const cap = Math.max(loan.termMonths, 0);
  const rows: LoanScheduleRow[] = [];
  for (let k = 1; k <= cap; k++) {
    const dayKey = nthInstallmentDayKey(
      loan.firstInstallmentDayKey,
      k,
      loan.paymentDay,
      loan.weekendRule,
    );
    const amount = hasProrated && k === 1 ? loan.firstInstallment : loan.currentInstallment;
    let status: LoanScheduleRow['status'] = 'upcoming';
    if (loan.isImport && loan.importedAsOfDayKey && dayKey <= loan.importedAsOfDayKey) {
      status = 'imported';
    } else if (dayKey <= today) {
      status = 'paid';
    }
    rows.push({ k, dayKey, amount, status });
  }
  return rows;
}

export type UseLoanDetailResult = {
  isLoading: boolean;
  loan: LoanDetail | null;
  categoryId: string | undefined;
  tranches: LoanTranche[];
  amortizationEvents: AmortizationEvent[];
  interestBreakdown: InterestBreakdown | null;
  currentTranche: LoanTranche | null;
  feeTotal: number;
  totalPaid: number;
  originalPrincipal: number;
  effectiveRemainingPrincipal: number;
  installmentsRemaining: number;
  reconciliationWarnings: ReconciliationWarningLite[];
  notifications: LoanNotificationLite[];
  balanceAdjustments: LoanBalanceAdjustment[];
  schedule: LoanScheduleRow[];
  categories: Category[];
  setNextReviewDate: (nextReviewDate: string | null) => Promise<void>;
};

function emptyDetailResult(categories: Category[]): UseLoanDetailResult {
  return {
    isLoading: false,
    loan: null,
    categoryId: undefined,
    tranches: [],
    amortizationEvents: [],
    interestBreakdown: null,
    currentTranche: null,
    feeTotal: 0,
    totalPaid: 0,
    originalPrincipal: 0,
    effectiveRemainingPrincipal: 0,
    installmentsRemaining: 0,
    reconciliationWarnings: [],
    notifications: [],
    balanceAdjustments: [],
    schedule: [],
    categories,
    setNextReviewDate: async () => undefined,
  };
}

/**
 * useLoanDetail(loanId) — the full loan ledger over the six loan reads
 * (loan, rate periods, amortization events, balance adjustments,
 * notifications, linked recurring) plus the computed schedule and the
 * bound `setNextReviewDate` write. The write scope is the loan's own
 * tables (a write to any of them re-reads only this loan's detail).
 */
export function useLoanDetail(loanId: string | undefined): UseLoanDetailResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_loans', 'finance_loan_rate_periods', 'finance_loan_amortization_events', 'finance_notifications', 'finance_recurring', 'finance_loan_balance_adjustments', 'finance_categories', 'share_grants']);
  const [result, setResult] = useState<UseLoanDetailResult | null>(null);

  const setNextReviewDate = useCallback(
    async (nextReviewDate: string | null) => {
      if (!loanId) return;
      await loanRepository.update(loanId, {
        nextReviewDate: nextReviewDate ?? undefined,
      } as Partial<Loan>);
    },
    [loanId],
  );

  const load = useCallback(async () => {
    if (!loanId || !userId) {
      setResult(emptyDetailResult([]));
      return;
    }

    const [detail, categories] = await Promise.all([
      loanRepository.getDetail(loanId),
      categoryRepository.list(userId),
    ]);

    if (!detail.loan) {
      setResult(emptyDetailResult(categories ?? []));
      return;
    }

    const today = new Date().toISOString().slice(0, 10);

    setResult({
      isLoading: false,
      loan: { ...detail.loan, _id: '' } as LoanDetail,
      categoryId: detail.categoryId,
      tranches: detail.tranches,
      amortizationEvents: detail.amortizationEvents.map((a) => ({
        ...a,
        _id: '',
      })),
      interestBreakdown: detail.interestBreakdown
        ? {
            byYear: detail.interestBreakdown.byYear ?? {},
            totalInterest: detail.interestBreakdown.totalInterest,
            totalPrincipal: detail.interestBreakdown.totalPrincipal,
            remainingPrincipal: detail.interestBreakdown.remainingPrincipal,
          }
        : null,
      currentTranche: detail.currentTranche,
      feeTotal: detail.feeTotal,
      totalPaid: detail.totalPaid,
      originalPrincipal: detail.originalPrincipal,
      effectiveRemainingPrincipal: detail.effectiveRemainingPrincipal,
      installmentsRemaining: detail.installmentsRemaining,
      reconciliationWarnings: detail.reconciliationWarnings,
      notifications: detail.notifications.map((n) => ({
        _id: n.id,
        kind: n.kind,
        dayKey: n.dayKey,
        ...(n.readAt != null ? { readAt: n.readAt } : {}),
        ...(n.dismissedAt != null ? { dismissedAt: n.dismissedAt } : {}),
      })),
      balanceAdjustments: detail.balanceAdjustments,
      schedule: buildLoanSchedule(detail.loan, today),
      categories: categories ?? [],
      setNextReviewDate,
    });
  }, [loanId, userId, setNextReviewDate]);

  useEffect(() => {
    setResult(null);
    load();
  }, [load, writeCount]);

  return result ?? {
    ...emptyDetailResult([]),
    isLoading: true,
  };
}

// ── Auxiliary hooks (list + projection + actions) ─────────────────────

export type LoanListRow = {
  loanId: string;
  userId: string;
  name: string;
  rateType: LoanRateType;
  initialRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  currentInstallment: number;
  remainingPrincipal: number;
  totalPaid: number;
  progress: number;
  categoryId?: string;
  firstInstallmentOverride?: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
  completedAt?: number;
};

export type UseLoanListResult = {
  isLoading: boolean;
  loans: LoanListRow[];
};

export function useLoanList(): UseLoanListResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_loans', 'finance_recurring', 'finance_loan_amortization_events', 'share_grants']);
  const [loans, setLoans] = useState<LoanListRow[] | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) {
      setLoans([]);
      return;
    }
    const rows = await loanRepository.getStatusList(userId);
    setLoans(rows as LoanListRow[]);
  }, [userId]);

  useEffect(() => {
    setLoans(undefined);
    load();
  }, [load, writeCount]);

  return {
    isLoading: loans === undefined,
    loans: loans ?? [],
  };
}

export type UseYearlyLoansProjectionResult = {
  isLoading: boolean;
  byMonth: Record<string, number>;
  yearTotal: number;
};

export function useYearlyLoansProjection(year: number): UseYearlyLoansProjectionResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_loans', 'finance_loan_rate_periods', 'share_grants']);
  const [projection, setProjection] = useState<{ byMonth: Record<string, number>; yearTotal: number } | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) {
      setProjection({ byMonth: {}, yearTotal: 0 });
      return;
    }
    const result = await loanRepository.getYearProjection(userId, year);
    setProjection(result);
  }, [userId, year]);

  useEffect(() => {
    setProjection(undefined);
    load();
  }, [load, writeCount]);

  return {
    isLoading: projection === undefined,
    byMonth: projection?.byMonth ?? {},
    yearTotal: projection?.yearTotal ?? 0,
  };
}

