import { useEffect, useRef } from 'react';
import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { accountRepository, budgetRepository, budgetRuleRepository, loanRepository, recurringRepository } from '@/lib/repositories';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { useSwipeableTab } from '@/shared/ui/components';
import { nextBusinessDay, previousBusinessDay } from '@/shared/utils/dateUtils';
import { buildMonthlyPlanningModel, formatDayKey, monthKeyParts, type MonthlyPlanningModel, type PlanningSource } from '../utils/monthlyPlanning';

export function useMonthlyPlanning(monthKey: string): { model?: MonthlyPlanningModel; isLoading: boolean; error?: unknown } {
  const userId = useCurrentUserId();
  const { refreshKey } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_recurring', 'finance_loans', 'finance_loan_rate_periods', 'finance_accounts', 'finance_account_balances', 'finance_transactions', 'share_grants']);
  const key = userId ? `user:${userId}:finance.monthly-planning:${monthKey}:v1` : `finance.monthly-planning:anonymous:${monthKey}`;
  const previousRefreshKey = useRef(refreshKey);
  const snapshot = useQueryRuntime<MonthlyPlanningModel | null>(key, async () => {
    if (!userId) return null;
    const [budget, recurrings, loans, accounts] = await Promise.all([
      budgetRepository.getActive(userId), recurringRepository.list(userId), loanRepository.list(userId), accountRepository.list(userId),
    ]);
    const rules = budget
      ? await budgetRuleRepository.listByBudget(budget.id)
      : await budgetRuleRepository.listByUser(userId);
    const { year, month } = monthKeyParts(monthKey);
    const sources: PlanningSource[] = [];
    const linkedLoanIds = new Set<string>();
    for (const recurring of recurrings) {
      if (!recurring.isActive || recurring.kind === 'billing_cycle') continue;
      if (recurring.loanId) linkedLoanIds.add(String(recurring.loanId));
      const rawDays = recurringRepository.getDueDatesInMonth(recurring, year, month);
      const dayKeys = rawDays.map((day) => {
        const base = new Date(year, month - 1, day);
        const effective = recurring.weekendRule === 'next' ? nextBusinessDay(base) : recurring.weekendRule === 'previous' ? previousBusinessDay(base) : base;
        return formatDayKey(effective.getFullYear(), effective.getMonth() + 1, effective.getDate());
      }).filter((dayKey) => dayKey.startsWith(monthKey));
      sources.push({ id: String((recurring as { id?: string }).id ?? recurring.name), source: 'recurring', kind: recurring.kind === 'income' ? 'income' : 'expense', amount: recurring.amount, label: recurring.name, accountId: String(recurring.accountId), categoryId: String(recurring.categoryId), dayKeys, ...(recurring.loanId ? { loanId: String(recurring.loanId), recurringId: String((recurring as { id?: string }).id ?? '') } : {}) });
    }
    for (const loan of loans) {
      const loanId = String((loan as { id?: string }).id ?? loan.name);
      if (loan.completedAt || linkedLoanIds.has(loanId) || (loan.recurringId && linkedLoanIds.has(String(loan.recurringId)))) continue;
      if (!loan.accountId || !loan.categoryId || loan.currentInstallment <= 0) continue;
      const rawDay = loan.paymentDay === 0 ? new Date(year, month, 0).getDate() : Math.min(loan.paymentDay, new Date(year, month, 0).getDate());
      const day = new Date(year, month - 1, rawDay);
      const firstMonth = loan.firstInstallmentDayKey?.slice(0, 7) ?? loan.startDate.slice(0, 7);
      if (monthKey < firstMonth) continue;
      sources.push({ id: loanId, source: 'loan', kind: 'expense', amount: loan.currentInstallment, label: loan.name, accountId: String(loan.accountId), categoryId: String(loan.categoryId), dayKeys: [formatDayKey(year, month, day.getDate())], loanId });
    }
    const recurringRuleIds = new Set(recurrings.map((r) => r.budgetRuleId ? String(r.budgetRuleId) : ''));
    for (const rule of rules) {
      if (!rule.isActive || rule.pillar !== 'expense' || recurringRuleIds.has(String(rule.id))) continue;
      if (rule.kind === 'one_month' && rule.monthKey !== monthKey) continue;
      if (rule.kind === 'fixed' && rule.monthKey && rule.monthKey !== monthKey) continue;
      if (!rule.amount || rule.amount <= 0) continue;
      sources.push({ id: String(rule.id), source: 'budgetRule', kind: 'expense', amount: rule.amount, label: t('finance.budgeted_item'), categoryId: String(rule.categoryId) });
    }
    return buildMonthlyPlanningModel(monthKey, sources, accounts.map((account) => ({ id: String(account.id), name: account.name, currentBalance: account.currentBalance, type: account.type })));
  }, { userId: userId ?? undefined, scopes: ['finance_budgets', 'finance_budget_rules', 'finance_recurring', 'finance_loans', 'finance_loan_rate_periods', 'finance_accounts', 'finance_account_balances', 'finance_transactions', 'share_grants'] });
  useEffect(() => { if (previousRefreshKey.current !== refreshKey) { previousRefreshKey.current = refreshKey; queryRuntime.invalidate({ key }); } }, [key, refreshKey]);
  return { model: snapshot?.data ?? undefined, isLoading: snapshot === undefined || Boolean(snapshot.isRefreshing), error: snapshot?.error };
}
