import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import {
  dashboardRepository,
  type DashboardAccountsPayload,
  type DashboardLoansPayload,
  type DashboardSummary,
} from '@/lib/repositories/finance/dashboardRepository';
import { loanNotificationRepository } from '@/lib/repositories/finance/loanNotificationRepository';
import { recurringRepository, type UpcomingRecurringEntry } from '@/lib/repositories/finance/recurringRepository';
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useSwipeableTab } from '@/shared/ui/components';
import type { LoanNotification, TransactionRow } from '@/lib/types/finance';
import { useEffect, useMemo, useRef } from 'react';

import { devFinanceLog } from '../devLog';
import { flattenCategoryTree, formatFinanceRelativeDay } from '../utils';
import type { FinanceTransaction, FinanceTransactionRowItem } from '../types/finance.types';
import { useVisibleAccounts } from './useFinanceSharing';
import { useStores } from './useStores';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function defaultMonthKey(): string {
  return toMonthKey(new Date());
}

const KIND_LABELS: Record<string, () => string> = {
  income: () => t('finance.kind_income'),
  expense: () => t('finance.kind_expense'),
  transfer: () => t('finance.kind_transfer'),
  investment: () => t('finance.kind_investment'),
  initial_balance: () => t('finance.kind_initial_balance'),
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind]?.() ?? kind;
}

/**
 * One query-runtime sub-read with its own entity write scope. A write to a
 * table only invalidates the sub-reads that declared it in their scope — a
 * single-entity write never refetches the other entities (per-entity
 * write-counter invalidation, 00-index.md condition 2).
 */
function useScopedQuery<T>(
  key: string,
  loader: () => Promise<T>,
  scopes: readonly string[],
  refreshKey: number,
  writeCount: number,
  userId: string | null,
) {
  const snapshot = useQueryRuntime<T>(key, loader, { userId: userId ?? undefined, scopes });
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [key, refreshKey, writeCount]);

  return snapshot;
}

export type UseFinanceDashboardReturn = {
  monthKey: string;
  isLoading: boolean;
  isRefreshing: boolean;
  hasData: boolean;
  error?: unknown;
  summary?: DashboardSummary;
  accounts?: DashboardAccountsPayload;
  loans?: DashboardLoansPayload;
  netWorth: number;
  checkingBalance: number;
  checkingMinusCreditBalance: number;
  savingsBalance: number;
  investmentBalance: number;
  netMonthly: number;
  loansTotalRemaining: number;
  loansMonthlyPayment: number;
  recurringBudget: number;
  recurringActual: number;
  recurringEffectiveCost: number;
  availableAfterObligations: number;
  upcomingRecurrings: UpcomingRecurringEntry[];
  unreadLoanNotifications: LoanNotification[];
  recentTransactions: FinanceTransactionRowItem[];
  categoryMap: Map<string, string>;
};

/**
 * The single month-keyed dashboard read (plan §2.2, finance slice 01-A).
 *
 * Folds the former `useFinanceOverview` + `useFinanceOverviewData` +
 * `useFinanceDashboard` + `useDashboardData` (+ `useFinanceDashboardAsOf`)
 * chain into one hook with per-entity query-runtime sub-reads:
 *   - `finance_monthly_summaries` composite (summary + balances + loan and
 *     recurring summaries) — the engine-owned derived row;
 *   - active recurrings with their next due (`finance_recurring`);
 *   - unread loan notifications (`finance_notifications`);
 *   - the month's transactions (recent-movements list, `finance_transactions`).
 *
 * Each sub-read keeps a narrow write scope, so a single-entity write only
 * refetches that entity.
 */
export function useFinanceDashboard(monthKey?: string): UseFinanceDashboardReturn {
  const resolvedMonthKey = useMemo(() => monthKey ?? toMonthKey(new Date()), [monthKey]);
  const userId = useCurrentUserId();

  const { refreshKey } = useSwipeableTab(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants']);
  const writeCount = useWriteCount(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants']);

  const dashboardSnapshot = useScopedQuery(
    userId ? `user:${userId}:finance.dashboard.full:${resolvedMonthKey}:v1` : `finance.dashboard.full:${resolvedMonthKey}:anonymous:v1`,
    () => (userId ? dashboardRepository.getFullDashboard(userId, resolvedMonthKey) : Promise.resolve(undefined)),
    ['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'],
    refreshKey,
    writeCount,
    userId,
  );

  const upcomingSnapshot = useScopedQuery(
    userId ? `user:${userId}:finance.recurring-upcoming:v1` : 'finance.recurring-upcoming:anonymous:v1',
    () => (userId ? recurringRepository.listUpcoming(userId) : Promise.resolve([] as UpcomingRecurringEntry[])),
    ['finance_recurring', 'share_grants'],
    refreshKey,
    useWriteCount(['finance_recurring', 'share_grants']),
    userId,
  );

  const notificationsSnapshot = useScopedQuery(
    userId ? `user:${userId}:finance.loan-notifications:v1` : 'finance.loan-notifications:anonymous:v1',
    () =>
      userId
        ? loanNotificationRepository.listNotifications(userId).then((rows) => rows.filter((row) => row.readAt == null))
        : Promise.resolve([] as LoanNotification[]),
    ['finance_notifications', 'share_grants'],
    refreshKey,
    useWriteCount(['finance_notifications', 'share_grants']),
    userId,
  );

  const monthTxSnapshot = useScopedQuery(
    userId ? `user:${userId}:finance.month-transactions:v1:${resolvedMonthKey}` : `finance.month-transactions:anonymous:v1:${resolvedMonthKey}`,
    () => (userId ? transactionRepository.list(userId, { monthKey: resolvedMonthKey }) : Promise.resolve([] as TransactionRow[])),
    ['finance_transactions', 'finance_split_items', 'share_grants'],
    refreshKey,
    useWriteCount(['finance_transactions', 'finance_split_items', 'share_grants']),
    userId,
  );

  const { accounts: visibleAccounts } = useVisibleAccounts();
  const { stores } = useStores();

  const dashboard = dashboardSnapshot?.data;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    const nodes = (dashboard?.summary?.categories ?? []).map((row) => ({
      id: row.categoryId,
      name: row.name,
      parentIds: row.parentIds ?? null,
    }));
    for (const category of flattenCategoryTree(nodes)) {
      map.set(category.id, category.name);
    }
    return map;
  }, [dashboard?.summary?.categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of visibleAccounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [visibleAccounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  const recentTransactions = useMemo<FinanceTransactionRowItem[]>(() => {
    const rows = (monthTxSnapshot?.data ?? []).slice(0, 5);
    return rows.map((tx) => {
      const categoryName = categoryMap.get(tx.categoryId ?? '') ?? kindLabel(tx.kind);
      const accountName = accountMap.get(String(tx.accountId ?? '')) ?? '';
      const storeName = tx.storeId ? storeMap.get(String(tx.storeId)) : undefined;
      return {
        tx: tx as unknown as FinanceTransaction,
        categoryName,
        accountName,
        ...(storeName ? { storeName } : {}),
        detail: `${categoryName} · ${formatFinanceRelativeDay(tx.dayKey)}`,
      };
    });
  }, [categoryMap, accountMap, storeMap, monthTxSnapshot?.data]);

  const hasData = dashboard !== undefined;
  const isLoading = dashboard === undefined && (dashboardSnapshot === undefined || dashboardSnapshot.isRefreshing);

  if (__DEV__) {
    devFinanceLog('dashboard_query', {
      monthKey: resolvedMonthKey,
      hasDashboard: dashboard !== undefined,
    });
  }

  return {
    monthKey: resolvedMonthKey,
    isLoading,
    isRefreshing: Boolean(dashboardSnapshot?.isRefreshing || upcomingSnapshot?.isRefreshing || notificationsSnapshot?.isRefreshing || monthTxSnapshot?.isRefreshing),
    hasData,
    error: dashboardSnapshot?.error ?? monthTxSnapshot?.error,
    summary: dashboard?.summary,
    accounts: dashboard?.accounts,
    loans: dashboard?.loans,
    netWorth: dashboard?.accounts?.netWorth ?? 0,
    checkingBalance: dashboard?.accounts?.checkingBalance ?? 0,
    checkingMinusCreditBalance: dashboard?.accounts?.checkingMinusCreditBalance ?? 0,
    savingsBalance: dashboard?.accounts?.savingsBalance ?? 0,
    investmentBalance: dashboard?.accounts?.investmentBalance ?? 0,
    netMonthly: dashboard?.summary?.netBalance ?? 0,
    loansTotalRemaining: dashboard?.loansSummary?.totalRemaining ?? 0,
    loansMonthlyPayment: dashboard?.loansSummary?.totalMonthlyPayment ?? 0,
    recurringBudget: dashboard?.recurringSummary?.budget ?? 0,
    recurringActual: dashboard?.recurringSummary?.actual ?? 0,
    recurringEffectiveCost: dashboard?.recurringSummary?.effectiveCost ?? 0,
    availableAfterObligations: dashboard?.accounts?.checkingMinusCreditBalance ?? 0,
    upcomingRecurrings: upcomingSnapshot?.data ?? [],
    unreadLoanNotifications: notificationsSnapshot?.data ?? [],
    recentTransactions,
    categoryMap,
  };
}
