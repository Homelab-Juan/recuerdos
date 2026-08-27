import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { loanRepository, loanNotificationRepository, categoryRepository } from '@/lib/repositories';
import type { Loan, LoanRatePeriod, LoanAmortizationEvent, LoanNotification, LoanBalanceAdjustment, Category } from '@/lib/types/finance';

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
  categories: Category[];
};

export function useLoanDetail(loanId: string | undefined): UseLoanDetailResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_loans', 'finance_loan_rate_periods', 'finance_loan_amortization_events', 'finance_notifications', 'finance_recurring', 'finance_loan_balance_adjustments', 'finance_categories', 'share_grants']);
  const [result, setResult] = useState<UseLoanDetailResult | null>(null);

  const load = useCallback(async () => {
    if (!loanId || !userId) {
      setResult({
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
        categories: [],
      });
      return;
    }

    let cancelled = false;
    const [detail, categories] = await Promise.all([
      loanRepository.getDetail(loanId),
      categoryRepository.list(userId),
    ]);
    if (cancelled) return;

    if (!detail.loan) {
      setResult({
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
        categories: categories ?? [],
      });
      return;
    }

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
      categories: categories ?? [],
    });

    return () => { cancelled = true; };
  }, [loanId, userId]);

  useEffect(() => {
    setResult(null);
    load();
  }, [load, writeCount]);

  return result ?? {
    isLoading: true,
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
    categories: [],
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

export function useSetNextReviewDate() {
  return useCallback(
    async (loanId: string, nextReviewDate: string | null) => {
      await loanRepository.update(loanId, {
        nextReviewDate: nextReviewDate ?? undefined,
      } as Partial<Loan>);
    },
    [],
  );
}
