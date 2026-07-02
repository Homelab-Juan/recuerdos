import { useMemo, useCallback, useState } from 'react';

import { getTodayKey, toDayKey } from '@/shared/utils/dateUtils';

import { formatFinanceMonthLabel } from '../utils';
import { useFinanceDashboardAsOf } from './useFinanceDashboardAsOf';
import { useFinanceScope } from './useFinanceScope';
import { toMonthKey } from './useFinanceDashboard';

export function useFinanceOverview() {
  const [selectedDate, setSelectedDate] = useState(new Date());

  const dayKey = useMemo(() => toDayKey(selectedDate), [selectedDate]);
  const monthKey = useMemo(() => toMonthKey(selectedDate), [selectedDate]);

  const { dashboard, isLoading } = useFinanceDashboardAsOf(dayKey);
  const scope = useFinanceScope();

  const isToday = dayKey === getTodayKey();

  const handlePrevMonth = useCallback(() => {
    setSelectedDate((prev) => {
      const d = new Date(prev);
      const currentDay = d.getDate();
      d.setMonth(d.getMonth() - 1);
      if (d.getDate() !== currentDay) d.setDate(0);
      return d;
    });
  }, []);

  const handleNextMonth = useCallback(() => {
    setSelectedDate((prev) => {
      const d = new Date(prev);
      const currentDay = d.getDate();
      d.setMonth(d.getMonth() + 1);
      if (d.getDate() !== currentDay) d.setDate(0);
      return d;
    });
  }, []);

  const handlePrevDay = useCallback(() => {
    setSelectedDate((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() - 1);
      return d;
    });
  }, []);

  const handleNextDay = useCallback(() => {
    setSelectedDate((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() + 1);
      return d;
    });
  }, []);

  const goToToday = useCallback(() => {
    setSelectedDate(new Date());
  }, []);

  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth() + 1;

  return {
    isLoading,
    selectedDate,
    setSelectedDate,
    dayKey,
    monthKey,
    isToday,
    year,
    month,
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
    availableAfterObligations: (dashboard?.accounts?.checkingMinusCreditBalance ?? 0) - (dashboard?.loansSummary?.totalMonthlyPayment ?? 0) - (dashboard?.recurringSummary?.effectiveCost ?? 0),
    todayExpenses: dashboard?.todayExpenses ?? 0,
    selectedDayExpenses: dashboard?.selectedDayExpenses ?? 0,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    handlePrevMonth,
    handleNextMonth,
    handlePrevDay,
    handleNextDay,
    goToToday,
    scope,
  };
}
