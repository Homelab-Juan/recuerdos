import { useMemo, useCallback, useState } from 'react';

import { formatFinanceMonthLabel } from '../utils';
import { toMonthKey, useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';

export function useFinanceOverview() {
  const [selectedMonthDate, setSelectedMonthDate] = useState(new Date());

  const monthKey = useMemo(() => toMonthKey(selectedMonthDate), [selectedMonthDate]);
  const { dashboard, hasData, isLoading, isRefreshing } = useFinanceDashboard(monthKey);
  const scope = useFinanceScope();

  const handlePrevMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
      return d;
    });
  }, []);

  const handleNextMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      d.setDate(1);
      d.setMonth(d.getMonth() + 1);
      return d;
    });
  }, []);

  const handlePrevYear = useCallback(() => {
    setSelectedMonthDate((prev) => new Date(prev.getFullYear() - 1, prev.getMonth(), 1));
  }, []);

  const handleNextYear = useCallback(() => {
    setSelectedMonthDate((prev) => new Date(prev.getFullYear() + 1, prev.getMonth(), 1));
  }, []);

  return {
    isLoading,
    isRefreshing,
    hasData,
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
    handlePrevYear,
    handleNextYear,
    scope,
  };
}
