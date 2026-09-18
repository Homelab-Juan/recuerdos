import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { loanRepository, recurringRepository } from '@/lib/repositories';
import { nthInstallmentDayKey } from '@/lib/repositories/finance/loanMath';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useSwipeableTab } from '@/shared/ui/components';
import type { Loan } from '@/lib/types/finance';
import { useEffect, useRef } from 'react';

import { useRecurringStatus } from './useRecurringStatus';
import { useSyncBudgetWithRecurrings } from './useSyncBudgetWithRecurrings';

export type RecurringYearGrid = {
  byCategoryMonth: Record<string, Record<string, number>>;
  yearTotalByCategory: Record<string, number>;
};

export type EligibleGoalRecurring = {
  recurringId: string;
  name: string;
  amount: number;
  frequency: string;
  interval?: number;
  nextDayKey: string;
};

export type YearlyLoansSummary = {
  /** Per-month sum of loan payments for every active loan. */
  byMonth: Record<string, number>;
  /** Year-aware total (loans that ended mid-year don't overcount). */
  yearTotal: number;
};

function defaultYear(): number {
  return new Date().getFullYear();
}

function isMoreThanMonthly(frequency: string, interval?: number): boolean {
  if (frequency === 'manual') return true;
  if (frequency === 'yearly') return true;
  if (frequency === 'intervalMonths' && (interval ?? 1) > 1) return true;
  if (frequency === 'intervalYears' && (interval ?? 1) > 1) return true;
  return false;
}

/** Pure year-aware loan projection (moved from `useFinanceLoansSummary`). */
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

const RECURRING_SCOPES = ['finance_recurring', 'share_grants'] as const;
const RECURRING_TX_SCOPES = ['finance_recurring', 'finance_transactions', 'share_grants'] as const;
const LOAN_PROJECTION_SCOPES = ['finance_loans', 'finance_loan_rate_periods', 'finance_loan_amortization_events', 'share_grants'] as const;

/**
 * The recurrings-surface view hook (plan §2.2, finance slice 02-B).
 *
 * Folds `useRecurringYearGrid` + `useSavingsGoalRecurrings` +
 * `useFinanceLoansSummary` into one hook of per-entity query-runtime reads:
 *   - the year projection grid (`finance_recurring`);
 * - eligible savings-goal recurrings (upcoming + manual, `finance_recurring`
 *   + `finance_transactions`);
 *   - the year-aware loans summary (`finance_loans` + rate/amortization).
 *
 * The recurring-status list stays the shared `useRecurringStatus` read and
 * the budget sync stays the `useSyncBudgetWithRecurrings` view mutation;
 * each read keeps its own write scope.
 */
export function useRecurringsView(yearArg?: number) {
  const year = yearArg ?? defaultYear();
  const userId = useCurrentUserId();

  const status = useRecurringStatus();
  const syncBudgetWithRecurrings = useSyncBudgetWithRecurrings();

  const { refreshKey } = useSwipeableTab([...RECURRING_SCOPES]);
  const writeCount = useWriteCount([...RECURRING_SCOPES]);
  const gridKey = userId
    ? `user:${userId}:finance.recurring-year-grid:v1:${year}`
    : `finance.recurring-year-grid:anonymous:v1:${year}`;
  const gridSnapshot = useQueryRuntime<RecurringYearGrid>(
    gridKey,
    () => (userId ? recurringRepository.getYearProjection(userId, year) : Promise.resolve({ byCategoryMonth: {}, yearTotalByCategory: {} } as RecurringYearGrid)),
    { userId: userId ?? undefined, scopes: [...RECURRING_SCOPES] },
  );
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: gridKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [gridKey, refreshKey, writeCount]);

  const { refreshKey: goalRefreshKey } = useSwipeableTab([...RECURRING_TX_SCOPES]);
  const goalWriteCount = useWriteCount([...RECURRING_TX_SCOPES]);
  const goalKey = userId
    ? `user:${userId}:finance.goal-recurrings:v1`
    : 'finance.goal-recurrings:anonymous:v1';
  const goalSnapshot = useQueryRuntime<EligibleGoalRecurring[]>(
    goalKey,
    async () => {
      if (!userId) return [] as EligibleGoalRecurring[];
      const [upcoming, manual] = await Promise.all([
        recurringRepository.listUpcoming(userId),
        recurringRepository.listManual(userId),
      ]);
      const byId = new Map<string, EligibleGoalRecurring>();
      for (const entry of upcoming) {
        if (entry.kind !== 'expense') continue;
        if (!isMoreThanMonthly(entry.frequency, entry.interval)) continue;
        const existing = byId.get(entry.recurringId);
        if (existing && existing.nextDayKey <= entry.nextDayKey) continue;
        byId.set(entry.recurringId, {
          recurringId: entry.recurringId,
          name: entry.name,
          amount: entry.amount,
          frequency: entry.frequency,
          interval: entry.interval,
          nextDayKey: entry.nextDayKey,
        });
      }
      for (const entry of manual) {
        if (entry.kind !== 'expense') continue;
        if (!byId.has(entry.recurringId)) {
          byId.set(entry.recurringId, {
            recurringId: entry.recurringId,
            name: entry.name,
            amount: entry.amount,
            frequency: 'manual',
            nextDayKey: '',
          });
        }
      }
      return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    { userId: userId ?? undefined, scopes: [...RECURRING_TX_SCOPES] },
  );
  const previousGoalRefreshKey = useRef(goalRefreshKey);
  const previousGoalWriteCount = useRef(goalWriteCount);
  useEffect(() => {
    if (previousGoalRefreshKey.current !== goalRefreshKey || previousGoalWriteCount.current !== goalWriteCount) {
      queryRuntime.invalidate({ key: goalKey });
    }
    previousGoalRefreshKey.current = goalRefreshKey;
    previousGoalWriteCount.current = goalWriteCount;
  }, [goalKey, goalRefreshKey, goalWriteCount]);

  const { refreshKey: loanRefreshKey } = useSwipeableTab([...LOAN_PROJECTION_SCOPES]);
  const loanWriteCount = useWriteCount([...LOAN_PROJECTION_SCOPES]);
  const loansKey = userId
    ? `user:${userId}:finance.loans-yearly:v1:${year}`
    : `finance.loans-yearly:anonymous:v1:${year}`;
  const loansSnapshot = useQueryRuntime<YearlyLoansSummary>(
    loansKey,
    async () => {
      if (!userId) return { byMonth: {}, yearTotal: 0 } as YearlyLoansSummary;
      const allLoans = await loanRepository.list(userId);
      return computeYearlyProjection(allLoans, year);
    },
    { userId: userId ?? undefined, scopes: [...LOAN_PROJECTION_SCOPES] },
  );
  const previousLoanRefreshKey = useRef(loanRefreshKey);
  const previousLoanWriteCount = useRef(loanWriteCount);
  useEffect(() => {
    if (previousLoanRefreshKey.current !== loanRefreshKey || previousLoanWriteCount.current !== loanWriteCount) {
      queryRuntime.invalidate({ key: loansKey });
    }
    previousLoanRefreshKey.current = loanRefreshKey;
    previousLoanWriteCount.current = loanWriteCount;
  }, [loansKey, loanRefreshKey, loanWriteCount]);

  return {
    recurringStatus: status.recurring ?? [],
    recurringStatusLoading: status.isLoading,
    yearGrid: gridSnapshot?.data,
    goalRecurrings: goalSnapshot?.data ?? [],
    loansSummary: loansSnapshot?.data,
    year,
    syncBudgetWithRecurrings,
    isLoading:
      status.recurring === undefined ||
      gridSnapshot?.data === undefined ||
      loansSnapshot?.data === undefined,
    isRefreshing: Boolean(
      gridSnapshot?.isRefreshing || goalSnapshot?.isRefreshing || loansSnapshot?.isRefreshing,
    ),
    hasData:
      status.recurring !== undefined &&
      gridSnapshot?.data !== undefined &&
      loansSnapshot?.data !== undefined,
    error: gridSnapshot?.error ?? loansSnapshot?.error,
  };
}
