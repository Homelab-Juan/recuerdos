// useLoanDetail — subscribes to the getLoanDetail query for a
// single loan. Returns the loan, its rate tranches, its amortization
// events, the interest/fee breakdown, the active tranche, and the
// loan's review notifications.
//
// The auxiliary hooks (useLoanList, useYearlyLoansProjection,
// useDismissLoanNotification, useSetNextReviewDate) live in this
// file too because they share the same query family. If the file
// grows further they can be split.

import { useCallback, useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

import { useFinanceScope } from './useFinanceScope';

export type LoanRateType = 'fixed' | 'variable' | 'mixed';
export type AmortizationType = 'partial' | 'full';
export type AmortizationStrategy = 'reduce_installment' | 'reduce_term';

export type LoanDetail = {
  _id: Id<'finance_loans'>;
  _creationTime: number;
  userId: Id<'users'>;
  groupId?: Id<'finance_groups'>;
  accountId?: Id<'finance_accounts'>;
  name: string;
  startDate: string;
  termMonths: number;
  paymentDay: number;
  rateType: LoanRateType;
  initialRate: number;
  mixedFixedMonths?: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
  currentInstallment: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  remainingPrincipal: number;
  completedAt?: number;
  firstInstallmentConsumedAt?: number;
  firstInstallmentOverride?: number;
  hasProrating?: boolean;
  originalPrincipal?: number;
  isImport?: boolean;
  importedAsOfDayKey?: string;
  installmentsAlreadyPaid?: number;
  recurringId?: Id<'finance_recurring'>;
  counterpartyId?: Id<'users'>;
  isDeleted: boolean;
  createdAt: number;
  updatedAt: number;
};

export type LoanTranche = { startDate: string; rate: number };

export type AmortizationEvent = {
  _id: Id<'finance_loan_amortization_events'>;
  loanId: Id<'finance_loans'>;
  dayKey: string;
  amount: number;
  type: AmortizationType;
  strategy: AmortizationStrategy;
  fee: { type: 'fixed' | 'percentage'; value: number };
  principalTransactionId?: Id<'finance_transactions'>;
  feeTransactionId?: Id<'finance_transactions'>;
  createdAt: number;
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
  /**
   * Outstanding principal at the end of the walk. Surfaced for
   * symmetry with the backend's `InterestBreakdown` so the
   * frontend type matches the response shape; consumers should
   * prefer `UseLoanDetailResult.effectiveRemainingPrincipal`
   * (which is the same value, sourced from the API directly).
   */
  remainingPrincipal: number;
};

export type LoanNotificationLite = {
  _id: Id<'finance_notifications'>;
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
  /**
   * Category id resolved from the loan's recurring (the loan doc
   * has no categoryId field — the recurring is the canonical
   * source). Undefined if the loan has no recurring, the recurring
   * is soft-deleted, or the recurring has no category.
   */
  categoryId: Id<"finance_categories"> | undefined;
  tranches: LoanTranche[];
  amortizationEvents: AmortizationEvent[];
  interestBreakdown: InterestBreakdown | null;
  currentTranche: LoanTranche | null;
  feeTotal: number;
  totalPaid: number;
  originalPrincipal: number;
  effectiveRemainingPrincipal: number;
  /**
   * Installments left in the schedule (prorated + regulars
   * minus what the merged stream already covers). Used by the
   * detail view's "Cuotas restantes" stat card.
   */
  installmentsRemaining: number;
  /**
   * Real transactions that diverge from the formula's prediction
   * by more than 2 cents. The detail screen surfaces these so the
   * user can see WHY the displayed number differs from the
   * bank's (e.g. value-date lag, bank-side rounding, manual
   * edit). Stage 4 will decide the UI treatment.
   */
  reconciliationWarnings: ReconciliationWarningLite[];
  notifications: LoanNotificationLite[];
};

export function useLoanDetail(loanId: Id<'finance_loans'> | undefined): UseLoanDetailResult {
  const data = useCachedQuery(
    api['finance/loans'].getLoanDetail,
    loanId ? { loanId } : 'skip',
  );
  return useMemo<UseLoanDetailResult>(() => {
    if (!data) {
      return {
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
      };
    }
    return {
      isLoading: false,
      loan: data.loan as LoanDetail,
      categoryId: data.categoryId as Id<'finance_categories'> | undefined,
      tranches: data.tranches,
      amortizationEvents: data.amortizationEvents as AmortizationEvent[],
      interestBreakdown: data.interestBreakdown,
      currentTranche: data.currentTranche,
      feeTotal: data.feeTotal,
      totalPaid: data.totalPaid,
      originalPrincipal: data.originalPrincipal,
      effectiveRemainingPrincipal: data.effectiveRemainingPrincipal,
      installmentsRemaining: data.installmentsRemaining,
      reconciliationWarnings:
        (data.reconciliationWarnings as ReconciliationWarningLite[] | undefined) ?? [],
      notifications: data.notifications as LoanNotificationLite[],
    };
  }, [data]);
}

// ── Auxiliary hooks (list + projection + actions) ─────────────────────

export type LoanListRow = {
  loanId: Id<'finance_loans'>;
  userId: Id<'users'>;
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
  // Resolved from the loan's recurring. Used by the list-row edit
  // modal to pre-select the saved category.
  categoryId?: Id<'finance_categories'>;
  // Manual override of the prorated first installment. Used by
  // the list-row edit modal to pre-fill the override field.
  firstInstallmentOverride?: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
  completedAt?: number;
  isDeleted: boolean;
};

export type UseLoanListResult = {
  isLoading: boolean;
  loans: LoanListRow[];
};

export function useLoanList(): UseLoanListResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scope = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const data = useCachedQuery(api['finance/loans'].getLoanStatus, scope);
  return useMemo<UseLoanListResult>(() => {
    if (!data) return { isLoading: true, loans: [] };
    return { isLoading: false, loans: data.loans as LoanListRow[] };
  }, [data]);
}

export type UseYearlyLoansProjectionResult = {
  isLoading: boolean;
  byMonth: Record<string, number>;
  yearTotal: number;
};

export function useYearlyLoansProjection(year: number): UseYearlyLoansProjectionResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scope = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const data = useCachedQuery(api['finance/loans'].getYearlyLoansProjection, {
    year,
    ...scope,
  });
  return useMemo<UseYearlyLoansProjectionResult>(() => {
    if (!data) return { isLoading: true, byMonth: {}, yearTotal: 0 };
    return { isLoading: false, byMonth: data.byMonth, yearTotal: data.yearTotal };
  }, [data, year]);
}

export function useSetNextReviewDate() {
  const setMutation = useConvexMutation(api['finance/loans'].setNextReviewDate);
  return useCallback(
    async (loanId: Id<'finance_loans'>, nextReviewDate: string | null) => {
      await setMutation({ loanId, nextReviewDate });
    },
    [setMutation],
  );
}
