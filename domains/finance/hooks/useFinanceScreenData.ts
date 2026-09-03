import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useEffect, useMemo, useRef, useState } from 'react';

import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';
import { categoryRepository, loanRepository, recurringRepository } from '@/lib/repositories';
import type { LoanStatusRow } from '@/lib/repositories/finance/loanRepository';
import { getTodayKey } from '@/shared/utils/dateUtils';

type RecurringRow = {
  recurringId: string;
  userId: string;
  name: string;
  amount: number;
  kind: string;
  frequency: string;
  dayOfMonth: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
  weekendRule?: "none" | "next" | "previous";
  createdAt?: number;
  hour: number;
  accountId: string;
  categoryId: string;
  loanId?: string;
};

import type { FinanceCategory, FinanceTransaction, FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../types/finance.types';
import {
    flattenCategoryTree,
    formatFinanceDayHeaderLabel,
    formatFinanceMonthLabel,
    formatFinanceRelativeDay,
} from '../utils';
import { toMonthKey, useFinanceDashboard } from './useFinanceDashboard';
import { useVisibleAccounts } from './useFinanceSharing';
import { usePaginatedTransactions } from './usePaginatedTransactions';
import { useStores } from './useStores';
import { useTransactions } from './useTransactions';

export type FinanceTransactionFilter = 'all' | 'expense' | 'income' | 'transfer';

const PLANNING_CATEGORY_SCOPES = ['finance_categories', 'share_grants'] as const;
const PLANNING_LOAN_SCOPES = ['finance_loans', 'share_grants'] as const;
const PLANNING_RECURRING_SCOPES = ['finance_recurring', 'share_grants'] as const;

export function createPlanningPrewarmJobs(userId: string): QueryPrewarmJob[] {
  return [
    {
      key: `user:${userId}:finance.categories:v2:planning`,
      loader: () => categoryRepository.list(userId) as unknown as Promise<FinanceCategory[]>,
      options: { userId, scopes: PLANNING_CATEGORY_SCOPES },
    },
    {
      key: `user:${userId}:finance.loan-status:v2:planning`,
      loader: async () => ({ loans: await loanRepository.getStatusList(userId) }),
      options: { userId, scopes: PLANNING_LOAN_SCOPES },
    },
    {
      key: `user:${userId}:finance.recurring-list:v2:planning`,
      loader: async () => ({ recurring: (await recurringRepository.list(userId)).map((row) => ({ ...row, recurringId: row.id })) as RecurringRow[] }),
      options: { userId, scopes: PLANNING_RECURRING_SCOPES },
    },
  ];
}

export function useFinanceOverviewData(monthKey: string) {
  const { dashboard, isLoading: dashboardLoading, isRefreshing: dashboardRefreshing, error: dashboardError } = useFinanceDashboard(monthKey);
  const { transactions, isLoading: transactionsLoading, isRefreshing: transactionsRefreshing, error: transactionsError } = useTransactions({ monthKey });
  const { accounts, isLoading: accountsLoading, isRefreshing: accountsRefreshing, error: accountsError } = useVisibleAccounts();
  const { stores } = useStores();

  const isLoading = dashboardLoading || transactionsLoading || accountsLoading;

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
    isRefreshing: Boolean(dashboardRefreshing || transactionsRefreshing || accountsRefreshing),
    error: dashboardError ?? transactionsError ?? accountsError,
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
  const userId = useCurrentUserId();
  const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);
  const [categories, setCategories] = useState<FinanceCategory[] | undefined>(undefined);
  const [categoriesRefreshing, setCategoriesRefreshing] = useState(false);
  const [categoriesError, setCategoriesError] = useState<unknown>();
  const categoriesLoaded = useRef(false);

  useEffect(() => {
    if (!userId) {
      setCategories(undefined);
      return;
    }
    setCategoriesRefreshing(categoriesLoaded.current);
    setCategoriesError(undefined);
    let cancelled = false;
    categoryRepository.list(userId).then((rows) => {
      if (cancelled) return;
      setCategories(rows as unknown as FinanceCategory[]);
      categoriesLoaded.current = true;
      setCategoriesRefreshing(false);
    }).catch((error) => {
      if (cancelled) return;
      setCategoriesRefreshing(false);
      setCategoriesError(error);
    });
    return () => { cancelled = true; };
  }, [userId, categoryWriteCount]);

  const transactionState = useTransactions({ monthKey });
  const { accounts, isLoading: accountsLoading, isRefreshing: accountsRefreshing, error: accountsError } = useVisibleAccounts();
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
    isRefreshing: Boolean(transactionState.isRefreshing || accountsRefreshing || categoriesRefreshing),
    error: transactionState.error ?? categoriesError ?? accountsError,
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
  const userId = useCurrentUserId();
  const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);
  const [categories, setCategories] = useState<FinanceCategory[] | undefined>(undefined);

  useEffect(() => {
    if (!userId) {
      setCategories(undefined);
      return;
    }
    let cancelled = false;
    categoryRepository.list(userId).then((rows) => {
      if (cancelled) return;
      setCategories(rows as unknown as FinanceCategory[]);
    });
    return () => { cancelled = true; };
  }, [userId, categoryWriteCount]);

  const paginatedState = usePaginatedTransactions();
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();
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
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_categories', 'finance_accounts', 'share_grants']);
  const { dashboard, isLoading: dashboardLoading, isRefreshing: dashboardRefreshing, error: dashboardError } = useFinanceDashboard(toMonthKey(new Date()));
  const [categories, setCategories] = useState<FinanceCategory[] | undefined>(undefined);
  const [categoriesRefreshing, setCategoriesRefreshing] = useState(false);
  const [categoriesError, setCategoriesError] = useState<unknown>();
  const categoriesLoaded = useRef(false);

  useEffect(() => {
    if (!userId) {
      setCategories(undefined);
      return;
    }
    let cancelled = false;
    setCategoriesRefreshing(categoriesLoaded.current);
    setCategoriesError(undefined);
    categoryRepository.list(userId).then((rows) => {
      if (cancelled) return;
      setCategories(rows as unknown as FinanceCategory[]);
      categoriesLoaded.current = true;
      setCategoriesRefreshing(false);
    }).catch((e) => {
      if (!cancelled) { setCategoriesError(e); setCategoriesRefreshing(false); }
    });
    return () => { cancelled = true; };
  }, [userId, writeCount]);

  const isLoading = dashboardLoading || categories === undefined;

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
    isRefreshing: Boolean(dashboardRefreshing || categoriesRefreshing),
    error: dashboardError ?? categoriesError,
    accounts: dashboard?.accounts?.accounts ?? [],
    categories: categories ?? [],
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
    rootCategories,
  };
}

export function useFinancePlanningData() {
  const userId = useCurrentUserId();
  const planningJobs = useMemo(() => userId ? createPlanningPrewarmJobs(userId) : [], [userId]);
  const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);
  const loanWriteCount = useWriteCount(['finance_loans', 'share_grants']);
  const recurringWriteCount = useWriteCount(['finance_recurring', 'share_grants']);
  const { monthKey, isLoading: dashboardLoading, isRefreshing: dashboardRefreshing, error: dashboardError } = useFinanceDashboard();
  const categoriesJob = planningJobs[0];
  const categoriesKey = categoriesJob?.key ?? 'finance.categories:anonymous:v2:planning';
  const categoriesSnapshot = useQueryRuntime<FinanceCategory[]>(categoriesKey, (categoriesJob?.loader as (() => Promise<FinanceCategory[]>) | undefined) ?? (() => Promise.resolve([] as FinanceCategory[])), categoriesJob?.options);
  const previousCategoryWriteCount = useRef(categoryWriteCount);
  useEffect(() => {
    if (previousCategoryWriteCount.current !== categoryWriteCount) queryRuntime.invalidate({ key: categoriesKey });
    previousCategoryWriteCount.current = categoryWriteCount;
  }, [categoriesKey, categoryWriteCount]);

  const loansJob = planningJobs[1];
  const loansKey = loansJob?.key ?? 'finance.loan-status:anonymous:v2:planning';
  const loansSnapshot = useQueryRuntime<{ loans: LoanStatusRow[] }>(loansKey, (loansJob?.loader as (() => Promise<{ loans: LoanStatusRow[] }>) | undefined) ?? (() => Promise.resolve({ loans: [] as LoanStatusRow[] })), loansJob?.options);
  const previousLoanWriteCount = useRef(loanWriteCount);
  useEffect(() => {
    if (previousLoanWriteCount.current !== loanWriteCount) queryRuntime.invalidate({ key: loansKey });
    previousLoanWriteCount.current = loanWriteCount;
  }, [loanWriteCount, loansKey]);

  const recurringJob = planningJobs[2];
  const recurringKey = recurringJob?.key ?? 'finance.recurring-list:anonymous:v2:planning';
  const recurringSnapshot = useQueryRuntime<{ recurring: RecurringRow[] }>(recurringKey, (recurringJob?.loader as (() => Promise<{ recurring: RecurringRow[] }>) | undefined) ?? (() => Promise.resolve({ recurring: [] as RecurringRow[] })), recurringJob?.options);
  const previousRecurringWriteCount = useRef(recurringWriteCount);
  useEffect(() => {
    if (previousRecurringWriteCount.current !== recurringWriteCount) queryRuntime.invalidate({ key: recurringKey });
    previousRecurringWriteCount.current = recurringWriteCount;
  }, [recurringKey, recurringWriteCount]);

  const categories = categoriesSnapshot?.data;
  const loanStatus = loansSnapshot?.data;
  const recurringStatus = recurringSnapshot?.data;
  const categoriesRefreshing = Boolean(categoriesSnapshot?.data !== undefined && categoriesSnapshot.isRefreshing);
  const loanRefreshing = Boolean(loansSnapshot?.data !== undefined && loansSnapshot.isRefreshing);
  const recurringRefreshing = Boolean(recurringSnapshot?.data !== undefined && recurringSnapshot.isRefreshing);
  const error = categoriesSnapshot?.error ?? loansSnapshot?.error ?? recurringSnapshot?.error;

  const { accounts, isLoading: accountsLoading, isRefreshing: accountsRefreshing, error: accountsError } = useVisibleAccounts();

  const isLoading = dashboardLoading || categories === undefined || loanStatus === undefined || recurringStatus === undefined || accountsLoading;

  return {
    isLoading,
    isRefreshing: Boolean(dashboardRefreshing || categoriesRefreshing || loanRefreshing || recurringRefreshing || accountsRefreshing),
    error: error ?? dashboardError ?? accountsError,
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
