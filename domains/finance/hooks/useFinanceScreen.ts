import { useCallback, useMemo, useState } from 'react';

import { formatFinanceMonthLabel } from '../utils';
import { toMonthKey } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import {
    useFinanceAccountsData,
    useFinanceOverviewData,
    useFinancePlanningData,
    useFinanceTransactionsData,
    type FinanceTransactionFilter,
} from './useFinanceScreenData';
import { useVisibleAccounts } from './useFinanceSharing';
import { useTransactions } from './useTransactions';

export interface UseFinanceScreenOptions {
  initialMonthKey?: string;
}

export interface UseFinanceScreenReturn {
  overview: {
    isLoading: boolean;
    monthKey: string;
    monthLabel: string;
    netWorth: number;
    netMonthly: number;
    todayExpenses: number;
    summary: ReturnType<typeof useFinanceOverviewData>['summary'];
    recentTransactions: ReturnType<typeof useFinanceOverviewData>['recentTransactions'];
    categoryMap: ReturnType<typeof useFinanceOverviewData>['categoryMap'];
    handlePrev: () => void;
    handleNext: () => void;
    year: number;
    setYear: (year: number) => void;
    month: number;
    setMonth: (month: number) => void;
  };
  transactions: {
    isLoading: boolean;
    groupedTransactions: ReturnType<typeof useFinanceTransactionsData>['groupedTransactions'];
    accounts: ReturnType<typeof useFinanceTransactionsData>['accounts'];
    categories: ReturnType<typeof useFinanceTransactionsData>['categories'];
    leafCategories: ReturnType<typeof useFinanceTransactionsData>['leafCategories'];
    categoryMap: ReturnType<typeof useFinanceTransactionsData>['categoryMap'];
    txCount: number;
    monthLabel: string;
  };
  accounts: {
    isLoading: boolean;
    accounts: ReturnType<typeof useFinanceAccountsData>['accounts'];
    loanPlans: ReturnType<typeof useFinanceAccountsData>['loanPlans'];
    rootCategories: ReturnType<typeof useFinanceAccountsData>['rootCategories'];
  };
  planning: {
    isLoading: boolean;
    monthKey: string;
    monthLabel: string;
    categoryRows: ReturnType<typeof useFinancePlanningData>['categoryRows'];
    recurringPlans: ReturnType<typeof useFinancePlanningData>['recurringPlans'];
  };
  scope: ReturnType<typeof useFinanceScope>;
}

export function useFinanceScreen(options: UseFinanceScreenOptions = {}): UseFinanceScreenReturn {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const monthKey = useMemo(
    () => options.initialMonthKey ?? toMonthKey(new Date(year, month - 1)),
    [options.initialMonthKey, year, month],
  );

  const handlePrev = useCallback(() => {
    if (month === 1) {
      setMonth(12);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  }, []);

  const handleNext = useCallback(() => {
    if (month === 12) {
      setMonth(1);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  }, []);

  const scope = useFinanceScope();

  const overviewData = useFinanceOverviewData(monthKey);

  const { isLoading: transactionsLoading } = useTransactions({ monthKey });
  const { isLoading: accountsLoading } = useVisibleAccounts();

  const transactionsFilter: FinanceTransactionFilter = 'all';
  const transactionsPageData = useFinanceTransactionsData(monthKey, transactionsFilter);

  const accountsDataResult = useFinanceAccountsData();

  const planningData = useFinancePlanningData();

  return {
    overview: {
      isLoading: overviewData.isLoading,
      monthKey,
      monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
      netWorth: overviewData.netWorth,
      netMonthly: overviewData.netMonthly,
      todayExpenses: overviewData.todayExpenses,
      summary: overviewData.summary,
      recentTransactions: overviewData.recentTransactions,
      categoryMap: overviewData.categoryMap,
      handlePrev,
      handleNext,
      year,
      setYear,
      month,
      setMonth,
    },
    transactions: {
      isLoading: transactionsLoading || accountsLoading || transactionsPageData.isLoading,
      groupedTransactions: transactionsPageData.groupedTransactions,
      accounts: transactionsPageData.accounts,
      categories: transactionsPageData.categories,
      leafCategories: transactionsPageData.leafCategories,
      categoryMap: transactionsPageData.categoryMap,
      txCount: transactionsPageData.txCount,
      monthLabel: transactionsPageData.monthLabel,
    },
    accounts: {
      isLoading: accountsDataResult.isLoading,
      accounts: accountsDataResult.accounts,
      loanPlans: accountsDataResult.loanPlans,
      rootCategories: accountsDataResult.rootCategories,
    },
    planning: {
      isLoading: planningData.isLoading,
      monthKey: planningData.monthKey,
      monthLabel: planningData.monthLabel,
      categoryRows: planningData.categoryRows,
      recurringPlans: planningData.recurringPlans,
    },
    scope,
  };
}
