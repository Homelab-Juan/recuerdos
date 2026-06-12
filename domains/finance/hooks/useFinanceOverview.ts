import { useMemo, useCallback, useState } from 'react';

import { toMonthKey } from './useFinanceDashboard';
import { useFinanceOverviewData } from './useFinanceScreenData';
import { useFinanceScope } from './useFinanceScope';
import { formatFinanceMonthLabel } from '../utils';

export function useFinanceOverview(initialMonthKey?: string) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const monthKey = useMemo(
    () => initialMonthKey ?? toMonthKey(new Date(year, month - 1)),
    [initialMonthKey, year, month],
  );

  const handlePrev = useCallback(() => {
    if (month === 1) {
      setMonth(12);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  }, [month]);

  const handleNext = useCallback(() => {
    if (month === 12) {
      setMonth(1);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  }, [month]);

  const overviewData = useFinanceOverviewData(monthKey);
  const scope = useFinanceScope();

  return {
    isLoading: overviewData.isLoading,
    monthKey,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    summary: overviewData.summary,
    netWorth: overviewData.netWorth,
    checkingBalance: overviewData.checkingBalance,
    checkingMinusCreditBalance: overviewData.checkingMinusCreditBalance,
    savingsBalance: overviewData.savingsBalance,
    investmentBalance: overviewData.investmentBalance,
    netMonthly: overviewData.netMonthly,
    todayExpenses: overviewData.todayExpenses,
    recentTransactions: overviewData.recentTransactions,
    categoryMap: overviewData.categoryMap,
    handlePrev,
    handleNext,
    year,
    setYear,
    month,
    setMonth,
    scope,
  };
}