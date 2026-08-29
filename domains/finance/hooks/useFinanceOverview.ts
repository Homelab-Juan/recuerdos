import { useMemo, useCallback, useState } from 'react';

import { getTodayKey, toDayKey } from '@/shared/utils/dateUtils';

import { formatFinanceMonthLabel } from '../utils';
import { useFinanceDashboardAsOf } from './useFinanceDashboardAsOf';
import { useFinanceScope } from './useFinanceScope';
import { toMonthKey } from './useFinanceDashboard';

export function useFinanceOverview() {
  const [selectedMonthDate, setSelectedMonthDate] = useState(new Date());

  const monthKey = useMemo(() => toMonthKey(selectedMonthDate), [selectedMonthDate]);
  const dayKey = useMemo(() => {
    const today = new Date();
    if (toMonthKey(today) === monthKey) return getTodayKey();
    return toDayKey(new Date(selectedMonthDate.getFullYear(), selectedMonthDate.getMonth() + 1, 0));
  }, [monthKey, selectedMonthDate]);

  const { dashboard, hasData, isLoading, isRefreshing } = useFinanceDashboardAsOf(dayKey);
  const scope = useFinanceScope();

  const handlePrevMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      const currentDay = d.getDate();
      d.setMonth(d.getMonth() - 1);
      if (d.getDate() !== currentDay) d.setDate(0);
      return d;
    });
  }, []);

  const handleNextMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      const currentDay = d.getDate();
      d.setMonth(d.getMonth() + 1);
      if (d.getDate() !== currentDay) d.setDate(0);
      return d;
    });
  }, []);

  return {
    isLoading,
    isRefreshing,
    hasData,
    dayKey,
    monthKey,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    summary: dashboard?.summary,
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
    handlePrevMonth,
    handleNextMonth,
    scope,
  };
}
