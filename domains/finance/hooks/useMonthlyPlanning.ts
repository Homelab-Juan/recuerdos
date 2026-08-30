import { useEffect, useRef } from 'react';
import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { accountRepository, budgetRepository, budgetRuleRepository, goalRepository, loanRepository, recurringRepository } from '@/lib/repositories';
import { computePlannedForRule } from '@/lib/repositories/finance/budgetEngine';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { useSwipeableTab } from '@/shared/ui/components';
import { buildMonthlyPlanningModel, formatDayKey, getEffectiveRecurringDayKeys, isLoanCoveredByRecurring, monthKeyParts, type MonthlyPlanningModel, type PlanningSource } from '../utils/monthlyPlanning';
import { useActiveBudgetRow } from './useBudgets';

export function useMonthlyPlanning(monthKey: string): { model?: MonthlyPlanningModel; isLoading: boolean; error?: unknown } {
  const userId = useCurrentUserId();
  const { active: activeBudget } = useActiveBudgetRow();
  const { refreshKey } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_recurring', 'finance_loans', 'finance_loan_rate_periods', 'finance_accounts', 'finance_account_balances', 'finance_transactions', 'share_grants']);
  const activeBudgetId = activeBudget?._id ? String(activeBudget._id) : undefined;
  const budgetKey = activeBudgetId ?? 'pending-budget';
  const key = userId ? `user:${userId}:finance.monthly-planning:${monthKey}:${budgetKey}:v2` : `finance.monthly-planning:anonymous:${monthKey}`;
  const previousRefreshKey = useRef(refreshKey);
  const snapshot = useQueryRuntime<MonthlyPlanningModel | null>(key, async () => {
    if (!userId) return null;
    const [budget, recurrings, loans, accounts, goals] = await Promise.all([
      activeBudgetId ? budgetRepository.getById(activeBudgetId) : Promise.resolve(null), recurringRepository.list(userId), loanRepository.list(userId), accountRepository.list(userId), goalRepository.list(userId, { active: true }),
    ]);
    const rules = budget
      ? await budgetRuleRepository.listByBudget(budget.id)
      : await budgetRuleRepository.listByUser(userId);
    const { year, month } = monthKeyParts(monthKey);
    const sources: PlanningSource[] = [];
    const linkedLoanIds = new Set<string>();
    const recurringLinks = recurrings.map((r) => ({
      id: String((r as { id?: string }).id ?? r.name),
      ...( (r as { convexId?: string }).convexId ? { convexId: String((r as { convexId?: string }).convexId) } : {}),
      ...(r.loanId ? { loanId: String(r.loanId) } : {}),
    }));
    for (const recurring of recurrings) {
      if (!recurring.isActive || recurring.kind === 'billing_cycle') continue;
      const recurringId = String((recurring as { id?: string; convexId?: string }).id ?? recurring.name);
      if (recurring.loanId) linkedLoanIds.add(String(recurring.loanId));
      const dayKeys = getEffectiveRecurringDayKeys(
        monthKey,
        recurring.weekendRule,
        (scheduledYear, scheduledMonth) => recurringRepository.getDueDatesInMonth(recurring, scheduledYear, scheduledMonth),
      );
      if (dayKeys.length === 0) continue;
      sources.push({ id: recurringId, source: 'recurring', kind: recurring.kind === 'income' ? 'income' : 'expense', amount: recurring.amount, label: recurring.name, accountId: String(recurring.accountId), categoryId: String(recurring.categoryId), dayKeys, ...(recurring.loanId ? { loanId: String(recurring.loanId), recurringId } : {}) });
    }
    for (const loan of loans) {
      const loanId = String((loan as { id?: string }).id ?? loan.name);
      const loanConvexId = (loan as { convexId?: string }).convexId;
      if (loan.completedAt || linkedLoanIds.has(loanId) || (loanConvexId && linkedLoanIds.has(String(loanConvexId))) || isLoanCoveredByRecurring({ id: loanId, ...(loanConvexId ? { convexId: String(loanConvexId) } : {}), ...(loan.recurringId ? { recurringId: String(loan.recurringId) } : {}) }, recurringLinks)) continue;
      if (!loan.accountId || !loan.categoryId || loan.currentInstallment <= 0) continue;
      const rawDay = loan.paymentDay === 0 ? new Date(year, month, 0).getDate() : Math.min(loan.paymentDay, new Date(year, month, 0).getDate());
      const day = new Date(year, month - 1, rawDay);
      const firstMonth = loan.firstInstallmentDayKey?.slice(0, 7) ?? loan.startDate.slice(0, 7);
      if (monthKey < firstMonth) continue;
      sources.push({ id: loanId, source: 'loan', kind: 'expense', amount: loan.currentInstallment, label: loan.name, accountId: String(loan.accountId), categoryId: String(loan.categoryId), dayKeys: [formatDayKey(year, month, day.getDate())], loanId });
    }
    const recurringRuleIds = new Set(recurrings.map((r) => r.budgetRuleId ? String(r.budgetRuleId) : ''));
    const goalById = new Map(goals.map((goal) => [String(goal.id), goal]));
    for (const rule of rules) {
      if (!rule.isActive || rule.pillar !== 'expense' || recurringRuleIds.has(String(rule.id))) continue;
      if (rule.kind === 'one_month' && rule.monthKey !== monthKey) continue;
      if (rule.kind === 'fixed' && rule.monthKey && rule.monthKey !== monthKey) continue;
      const plannedAmount = computePlannedForRule(rule, goalById, new Date(), monthKey);
      if (plannedAmount <= 0) continue;
      sources.push({ id: String(rule.id), source: 'budgetRule', kind: 'expense', amount: plannedAmount, label: t('finance.budgeted_item'), categoryId: String(rule.categoryId) });
    }
    return buildMonthlyPlanningModel(
      monthKey,
      sources,
      accounts.map((account) => ({
        id: String(account.id),
        name: account.name,
        currentBalance: account.currentBalance,
        type: account.type,
        parentAccountId: account.parentAccountId ? String(account.parentAccountId) : undefined,
      })),
    );
  }, { userId: userId ?? undefined, scopes: ['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_recurring', 'finance_loans', 'finance_loan_rate_periods', 'finance_accounts', 'finance_account_balances', 'finance_transactions', 'share_grants'] });
  useEffect(() => { if (previousRefreshKey.current !== refreshKey) { previousRefreshKey.current = refreshKey; queryRuntime.invalidate({ key }); } }, [key, refreshKey]);
  return { model: snapshot?.data ?? undefined, isLoading: snapshot === undefined || Boolean(snapshot.isRefreshing), error: snapshot?.error };
}
