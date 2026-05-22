import { useMemo } from 'react';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

import type { FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../types/finance.types';
import {
    formatFinanceDayHeaderLabel,
    formatFinanceMonthLabel,
    formatFinanceRelativeDay,
} from '../utils';
import { useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import { useVisibleAccounts } from './useFinanceSharing';
import { useTransactions } from './useTransactions';

export type FinanceTransactionFilter = 'all' | 'expense' | 'income' | 'transfer';

export function useFinanceOverviewData(monthKey: string) {
  const { dashboard, isLoading: dashboardLoading } = useFinanceDashboard(monthKey);
  const { transactions, transactions: transactionsData } = useTransactions({ monthKey });

  const isLoading = dashboardLoading || transactionsData === undefined;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of dashboard?.summary?.categories ?? []) {
      map.set(category.categoryId, category.name);
    }
    return map;
  }, [dashboard?.summary?.categories]);

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayExpenses = useMemo(
    () =>
      (transactions ?? [])
        .filter((tx) => tx.dayKey === todayKey && tx.kind === 'expense')
        .reduce((sum, tx) => sum + tx.amount, 0),
    [todayKey, transactions],
  );

  const recentTransactions = useMemo(() => (transactions ?? []).slice(0, 5), [transactions]);
  const recentTransactionRows = useMemo<FinanceTransactionRowItem[]>(
    () =>
      recentTransactions.map((tx) => {
        const categoryName = categoryMap.get(tx.categoryId) ?? tx.kind;
        return {
          tx,
          categoryName,
          detail: `${categoryName} · ${formatFinanceRelativeDay(tx.dayKey)}`,
        };
      }),
    [categoryMap, recentTransactions],
  );

  return {
    isLoading,
    dashboard,
    summary: dashboard?.summary,
    netWorth: dashboard?.accounts?.netWorth ?? 0,
    netMonthly: dashboard?.summary?.netBalance ?? 0,
    todayExpenses,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    recentTransactions: recentTransactionRows,
    categoryMap,
  };
}

export function useFinanceTransactionsData(monthKey: string, filter: FinanceTransactionFilter) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const transactionState = useTransactions({ monthKey });
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();
  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams);

  const isLoading = transactionState.isLoading || accountsLoading || categories === undefined;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);

  const filteredTransactions = useMemo(() => {
    const rows = transactionState.transactions ?? [];
    if (filter === 'all') return rows;
    return rows.filter((tx) => tx.kind === filter);
  }, [filter, transactionState.transactions]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of filteredTransactions) {
      const categoryName = categoryMap.get(tx.categoryId) ?? tx.kind;
      const existing = groups.get(tx.dayKey) ?? [];
      groups.set(tx.dayKey, [
        ...existing,
        {
          tx,
          categoryName,
          detail: categoryName,
        },
      ]);
    }

    return Array.from(groups.entries())
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([dayKey, items]) => ({
        dayKey,
        label: formatFinanceDayHeaderLabel(dayKey),
        items,
      }));
  }, [categoryMap, filteredTransactions]);

  return {
    ...transactionState,
    isLoading,
    accounts: accounts ?? [],
    categories: categories ?? [],
    leafCategories,
    categoryMap,
    filteredTransactions,
    groupedTransactions,
    txCount: (transactionState.transactions ?? []).length,
    monthLabel: formatFinanceMonthLabel(monthKey, 'short'),
  };
}

export function useFinanceAccountsData() {
  const { dashboard, plans, isLoading: dashboardLoading } = useFinanceDashboard();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams);
  const isLoading = dashboardLoading || categories === undefined;

  const loanPlans = useMemo(
    () => (plans ?? []).filter((plan) => 'kind' in plan && plan.kind === 'loan'),
    [plans],
  );

  const rootCategories = useMemo(
    () => (categories ?? []).filter((category) => !category.parentId && category.isLeaf),
    [categories],
  );

  return {
    isLoading,
    accounts: dashboard?.accounts?.accounts ?? [],
    categories: categories ?? [],
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
    loanPlans,
    rootCategories,
  };
}

export function useFinancePlanningData() {
  const { monthKey, plannedVsActual, plans, isLoading: dashboardLoading } = useFinanceDashboard();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams);
  const loanStatus = useCachedQuery(api["finance/loans"].getLoanStatus, scopeQueryParams);

  const isLoading = dashboardLoading || categories === undefined || loanStatus === undefined;

  const recurringPlans = useMemo(
    () =>
      (plans ?? []).filter(
        (plan) =>
          ('kind' in plan && (plan.kind === 'loan' || plan.kind === 'saving')) ||
          ('isRecurring' in plan && Boolean(plan.isRecurring)),
      ),
    [plans],
  );

  return {
    isLoading,
    monthKey,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    categoryRows: plannedVsActual?.rows ?? [],
    budgetRows: plannedVsActual?.rows ?? [],
    recurringPlans,
    loanRows: loanStatus?.loans ?? [],
    categories: categories ?? [],
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
  };
}
