import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';
import { categoryRepository, loanRepository, recurringRepository } from '@/lib/repositories';
import type { LoanStatusRow } from '@/lib/repositories/finance/loanRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { FinanceCategory } from '../types/finance.types';
import { flattenCategoryTree, formatFinanceMonthLabel } from '../utils';
import { toMonthKey, useFinanceDashboard } from './useFinanceDashboard';
import { useVisibleAccounts } from './useFinanceSharing';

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

const PLANNING_CATEGORY_SCOPES = ['finance_categories', 'share_grants'] as const;
const PLANNING_LOAN_SCOPES = ['finance_loans', 'share_grants'] as const;
const PLANNING_RECURRING_SCOPES = ['finance_recurring', 'share_grants'] as const;

export type PlanningPrewarmJobs = [
  QueryPrewarmJob<FinanceCategory[]> | undefined,
  QueryPrewarmJob<{ loans: LoanStatusRow[] }> | undefined,
  QueryPrewarmJob<{ recurring: RecurringRow[] }> | undefined,
];

export function createPlanningPrewarmJobs(userId: string): [
  QueryPrewarmJob<FinanceCategory[]>,
  QueryPrewarmJob<{ loans: LoanStatusRow[] }>,
  QueryPrewarmJob<{ recurring: RecurringRow[] }>,
] {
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

export function useFinanceAccountsData() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_categories', 'finance_accounts', 'share_grants']);
  const { accounts: accountsPayload, isLoading: dashboardLoading, isRefreshing: dashboardRefreshing, error: dashboardError } = useFinanceDashboard(toMonthKey(new Date()));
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
    accounts: accountsPayload?.accounts ?? [],
    categories: categories ?? [],
    leafCategories: (categories ?? []).filter((category) => category.isLeaf),
    rootCategories,
  };
}

export function useFinancePlanningData() {
  const userId = useCurrentUserId();
  const planningJobs = useMemo(() => userId ? createPlanningPrewarmJobs(userId) : ([undefined, undefined, undefined] as PlanningPrewarmJobs), [userId]);
  const [categoriesJob, loansJob, recurringJob] = planningJobs;
  const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);
  const loanWriteCount = useWriteCount(['finance_loans', 'share_grants']);
  const recurringWriteCount = useWriteCount(['finance_recurring', 'share_grants']);
  const { monthKey, isLoading: dashboardLoading, isRefreshing: dashboardRefreshing, error: dashboardError } = useFinanceDashboard();
  const categoriesKey = categoriesJob?.key ?? 'finance.categories:anonymous:v2:planning';
  const categoriesSnapshot = useQueryRuntime<FinanceCategory[]>(categoriesKey, categoriesJob?.loader ?? (() => Promise.resolve([] as FinanceCategory[])), categoriesJob?.options);
  const previousCategoryWriteCount = useRef(categoryWriteCount);
  useEffect(() => {
    if (previousCategoryWriteCount.current !== categoryWriteCount) queryRuntime.invalidate({ key: categoriesKey });
    previousCategoryWriteCount.current = categoryWriteCount;
  }, [categoriesKey, categoryWriteCount]);

  const loansKey = loansJob?.key ?? 'finance.loan-status:anonymous:v2:planning';
  const loansSnapshot = useQueryRuntime<{ loans: LoanStatusRow[] }>(loansKey, loansJob?.loader ?? (() => Promise.resolve({ loans: [] as LoanStatusRow[] })), loansJob?.options);
  const previousLoanWriteCount = useRef(loanWriteCount);
  useEffect(() => {
    if (previousLoanWriteCount.current !== loanWriteCount) queryRuntime.invalidate({ key: loansKey });
    previousLoanWriteCount.current = loanWriteCount;
  }, [loanWriteCount, loansKey]);

  const recurringKey = recurringJob?.key ?? 'finance.recurring-list:anonymous:v2:planning';
  const recurringSnapshot = useQueryRuntime<{ recurring: RecurringRow[] }>(recurringKey, recurringJob?.loader ?? (() => Promise.resolve({ recurring: [] as RecurringRow[] })), recurringJob?.options);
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
