import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { getTodayKey } from '@/shared/utils/dateUtils';

import type { FinanceCategory, FinanceTransaction, FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../types/finance.types';
import {
    flattenCategoryTree,
    formatFinanceDayHeaderLabel,
    formatFinanceMonthLabel,
    formatFinanceRelativeDay,
} from '../utils';
import { toMonthKey, useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import { useVisibleAccounts } from './useFinanceSharing';
import { usePaginatedTransactions } from './usePaginatedTransactions';
import { useStores } from './useStores';
import { useTransactions } from './useTransactions';

export type FinanceTransactionFilter = 'all' | 'expense' | 'income' | 'transfer';

export function useFinanceOverviewData(monthKey: string) {
  const { dashboard, isLoading: dashboardLoading } = useFinanceDashboard(monthKey);
  const { transactions, transactions: transactionsData } = useTransactions({ monthKey });
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();
  const { stores } = useStores();

  const isLoading = dashboardLoading || transactionsData === undefined || accountsLoading;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of dashboard?.summary?.categories ?? []) {
      map.set(category.categoryId, category.name);
    }
    return map;
  }, [dashboard?.summary?.categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  const todayKey = getTodayKey();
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
      const categoryName = categoryMap.get(tx.categoryId ?? '') ?? ({ income: t('finance.kind_income'), expense: t('finance.kind_expense'), transfer: t('finance.kind_transfer'), investment: t('finance.kind_investment'), initial_balance: t('finance.kind_initial_balance') } as Record<string, string>)[tx.kind] ?? tx.kind;
        const accountName = accountMap.get(String(tx.accountId ?? '')) ?? '';
        const storeName = tx.storeId ? storeMap.get(String(tx.storeId)) : undefined;
        return {
          tx: tx as unknown as FinanceTransaction,
          categoryName,
          accountName,
          ...(storeName ? { storeName } : {}),
          detail: `${categoryName} · ${formatFinanceRelativeDay(tx.dayKey)}`,
        };
      }),
    [categoryMap, accountMap, storeMap, recentTransactions],
  );

  return {
    isLoading,
    dashboard,
    summary: dashboard?.summary,
    netWorth: dashboard?.accounts?.netWorth ?? 0,
    checkingBalance: dashboard?.accounts?.checkingBalance ?? 0,
    checkingMinusCreditBalance: dashboard?.accounts?.checkingMinusCreditBalance ?? 0,
    savingsBalance: dashboard?.accounts?.savingsBalance ?? 0,
    investmentBalance: dashboard?.accounts?.investmentBalance ?? 0,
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
  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams) as
    | FinanceCategory[]
    | undefined;
  const { stores } = useStores();

  const isLoading = transactionState.isLoading || accountsLoading || categories === undefined;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);
  // A category is a "root" if it has no parents, OR its first
  // parent is not in the visible list (the orphan case — see
  // CategoryList for the same fix and the design rationale).
  const rootCategories = useMemo(() => {
    const knownIds = new Set((categories ?? []).map((c) => c.id));
    return (categories ?? []).filter((category) => {
      const parents = category.parentIds ?? [];
      if (parents.length === 0) return true;
      return !knownIds.has(parents[0]);
    });
  }, [categories]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of c.parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const categoryTreeForSelector = useMemo(
    () => flattenCategoryTree(categories ?? []),
    [categories],
  );

  const filteredTransactions = useMemo(() => {
    const rows = transactionState.transactions ?? [];
    if (filter === 'all') return rows;
    return rows.filter((tx) => tx.kind === filter);
  }, [filter, transactionState.transactions]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of filteredTransactions) {
      const categoryName = categoryMap.get(tx.categoryId ?? '') ?? ({ income: t('finance.kind_income'), expense: t('finance.kind_expense'), transfer: t('finance.kind_transfer'), investment: t('finance.kind_investment'), initial_balance: t('finance.kind_initial_balance') } as Record<string, string>)[tx.kind] ?? tx.kind;
      const accountName = accountMap.get(String(tx.accountId ?? '')) ?? '';
      const storeName = tx.storeId ? storeMap.get(String(tx.storeId)) : undefined;
      const existing = groups.get(tx.dayKey) ?? [];
      groups.set(tx.dayKey, [
        ...existing,
        {
          tx: tx as unknown as FinanceTransaction,
          categoryName,
          accountName,
          ...(storeName ? { storeName } : {}),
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
  }, [categoryMap, accountMap, storeMap, filteredTransactions]);

  return {
    ...transactionState,
    isLoading,
    accounts: accounts ?? [],
    categories: categories ?? [],
    leafCategories,
    rootCategories,
    parentCategoriesForSelector,
    categoryTreeForSelector,
    categoryMap,
    filteredTransactions,
    groupedTransactions,
    txCount: (transactionState.transactions ?? []).length,
    monthLabel: formatFinanceMonthLabel(monthKey, 'short'),
  };
}

export function usePaginatedTransactionsData(filter: FinanceTransactionFilter) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const paginatedState = usePaginatedTransactions();
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();
  const categories = useCachedQuery(api['finance/categories'].listCategories, scopeQueryParams) as
    | FinanceCategory[]
    | undefined;
  const { stores } = useStores();

  const isLoading = paginatedState.isLoadingFirst || accountsLoading || categories === undefined;

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of c.parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const categoryTreeForSelector = useMemo(
    () => flattenCategoryTree(categories ?? []),
    [categories],
  );

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  const filteredTransactions = useMemo(() => {
    const rows = paginatedState.transactions ?? [];
    if (filter === 'all') return rows;
    return rows.filter((tx) => tx.kind === filter);
  }, [filter, paginatedState.transactions]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of filteredTransactions) {
      const categoryName = categoryMap.get(tx.categoryId ?? '') ?? ({ income: t('finance.kind_income'), expense: t('finance.kind_expense'), transfer: t('finance.kind_transfer'), investment: t('finance.kind_investment'), initial_balance: t('finance.kind_initial_balance') } as Record<string, string>)[tx.kind] ?? tx.kind;
      const accountName = accountMap.get(String(tx.accountId ?? '')) ?? '';
      const storeName = tx.storeId ? storeMap.get(String(tx.storeId)) : undefined;
      const existing = groups.get(tx.dayKey) ?? [];
      groups.set(tx.dayKey, [
        ...existing,
        {
          tx: tx as unknown as FinanceTransaction,
          categoryName,
          accountName,
          ...(storeName ? { storeName } : {}),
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
  }, [categoryMap, accountMap, storeMap, filteredTransactions]);

  return {
    isLoading,
    isLoadingMore: paginatedState.isLoadingMore,
    loadMore: paginatedState.loadMore,
    hasMore: paginatedState.hasMore,
    accounts: accounts ?? [],
    categories: categories ?? [],
    leafCategories,
    parentCategoriesForSelector,
    categoryTreeForSelector,
    categoryMap,
    storeMap,
    filteredTransactions,
    groupedTransactions,
    transactions: paginatedState.transactions,
  };
}

export function useFinanceAccountsData() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const dashboard = useCachedQuery(api["finance/dashboard"].getFinanceDashboard, {
    monthKey: toMonthKey(new Date()),
    scope: 'all',
  });

  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams) as
    | FinanceCategory[]
    | undefined;
  const isLoading = dashboard === undefined || categories === undefined;

  // A category is a "root" if it has no parents, OR its first
  // parent is not in the visible list (the orphan case — the
  // account-sharing scenario where the owner sees a grantee's
  // category whose parent belongs to the grantee's private
  // account). Mirrors the CategoryList and flattenCategoryTree
  // logic.
  const rootCategories = useMemo(() => {
    const knownIds = new Set((categories ?? []).map((c) => c.id));
    return (categories ?? []).filter((category) => {
      if (!category.isLeaf) return false;
      const parents = category.parentIds ?? [];
      if (parents.length === 0) return true;
      return !knownIds.has(parents[0]);
    });
  }, [categories]);

  return {
    isLoading,
    accounts: dashboard?.accounts?.accounts ?? [],
    categories: categories ?? [],
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
    rootCategories,
  };
}

export function useFinancePlanningData() {
  const { monthKey, isLoading: dashboardLoading } = useFinanceDashboard();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const categories = useCachedQuery(api["finance/categories"].listCategories, scopeQueryParams) as
    | FinanceCategory[]
    | undefined;
  const loanStatus = useCachedQuery(api["finance/loans"].getLoanStatus, scopeQueryParams);
  const recurringStatus = useCachedQuery(api["finance/recurring"].listRecurring, scopeQueryParams);
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();

  const isLoading = dashboardLoading || categories === undefined || loanStatus === undefined || recurringStatus === undefined || accountsLoading;

  return {
    isLoading,
    monthKey,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    loanRows: loanStatus?.loans ?? [],
    recurringRows: recurringStatus?.recurring ?? [],
    categories: categories ?? [],
    categoryTreeForSelector: flattenCategoryTree(categories ?? []),
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
    accounts: accounts ?? [],
  };
}
