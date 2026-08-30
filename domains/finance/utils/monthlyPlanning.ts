import { nextBusinessDay, previousBusinessDay } from '@/shared/utils/dateUtils';

export type PlannedItemSource = 'recurring' | 'loan' | 'budgetRule';
export type PlannedItemKind = 'expense' | 'income' | 'transfer';

export type MonthlyPlannedItem = {
  id: string;
  sourceId: string;
  source: PlannedItemSource;
  kind: PlannedItemKind;
  monthKey: string;
  dayKey?: string;
  amount: number;
  label: string;
  accountId?: string;
  categoryId?: string;
  loanId?: string;
  recurringId?: string;
};

export type PlanningSource = {
  id: string;
  source: PlannedItemSource;
  kind: PlannedItemKind;
  amount: number;
  label: string;
  accountId?: string;
  categoryId?: string;
  dayKeys?: string[];
  loanId?: string;
  recurringId?: string;
  /** Source identity of a linked budget rule; used to avoid double counting. */
  budgetRuleId?: string;
};

export type PlanningAccount = {
  id: string;
  name: string;
  currentBalance: number;
  type?: string;
  parentAccountId?: string;
};

export type LoanPlanningLink = { id: string; convexId?: string; recurringId?: string };
export type RecurringPlanningLink = { id: string; convexId?: string; loanId?: string };

/** True when a loan already has a recurring cash-flow row to represent it. */
export function isLoanCoveredByRecurring(
  loan: LoanPlanningLink,
  recurrings: RecurringPlanningLink[],
): boolean {
  const loanIds = new Set([loan.id, loan.convexId].filter(Boolean).map(String));
  const recurringIds = new Set([loan.recurringId].filter(Boolean).map(String));
  return recurrings.some((recurring) =>
    (recurring.loanId && loanIds.has(String(recurring.loanId))) ||
    recurringIds.has(recurring.id) ||
    (!!recurring.convexId && recurringIds.has(String(recurring.convexId))),
  );
}

export type AccountFundingRow = {
  name: string;
  type?: string;
  monthlyRequired: number;
  currentBalance: number;
  transferNeeded: number;
  parentAccountId?: string;
  parentAccountName?: string;
  isCredit?: boolean;
  creditDebt?: number;
  items: MonthlyPlannedItem[];
};

export type MonthlyPlanningModel = {
  monthKey: string;
  datedItems: MonthlyPlannedItem[];
  undatedItems: MonthlyPlannedItem[];
  byAccount: Record<string, AccountFundingRow>;
  unallocated: { monthlyRequired: number; items: MonthlyPlannedItem[] };
  totals: { monthlyRequired: number; transferNeeded: number };
};

const cents = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;

export function buildMonthlyPlanningModel(
  monthKey: string,
  sources: PlanningSource[],
  accounts: PlanningAccount[],
): MonthlyPlanningModel {
  const items: MonthlyPlannedItem[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const amount = Math.abs(Number(source.amount));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (!source.dayKeys?.length && source.source !== 'budgetRule') continue;
    const days = source.dayKeys?.length ? source.dayKeys : [undefined];
    for (const dayKey of days) {
      const id = `${source.source}:${source.id}:${dayKey ?? 'undated'}:${source.accountId ?? 'unallocated'}`;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({ id, sourceId: source.id, source: source.source, kind: source.kind, monthKey, ...(dayKey ? { dayKey } : {}), amount: cents(amount), label: source.label, ...(source.accountId ? { accountId: source.accountId } : {}), ...(source.categoryId ? { categoryId: source.categoryId } : {}), ...(source.loanId ? { loanId: source.loanId } : {}), ...(source.recurringId ? { recurringId: source.recurringId } : {}) });
    }
  }
  const expenseItems = items.filter((item) => item.kind === 'expense');
  const byAccount: MonthlyPlanningModel['byAccount'] = {};
  const accountMap = new Map(accounts.map((a) => [String(a.id), a]));
  for (const account of accounts) {
    const isCredit = account.type === 'credit';
    const parentAccount = account.parentAccountId ? accountMap.get(String(account.parentAccountId)) : undefined;
    byAccount[account.id] = {
      name: account.name,
      ...(account.type ? { type: account.type } : {}),
      monthlyRequired: 0,
      currentBalance: account.currentBalance,
      transferNeeded: 0,
      ...(account.parentAccountId ? { parentAccountId: String(account.parentAccountId) } : {}),
      ...(parentAccount ? { parentAccountName: parentAccount.name } : {}),
      ...(isCredit ? { isCredit: true, creditDebt: cents(Math.max(0, -account.currentBalance)) } : {}),
      items: [],
    };
  }
  const unallocated = { monthlyRequired: 0, items: [] as MonthlyPlannedItem[] };
  for (const item of expenseItems) {
    if (item.accountId && byAccount[item.accountId]) {
      byAccount[item.accountId].items.push(item);
      byAccount[item.accountId].monthlyRequired = cents(byAccount[item.accountId].monthlyRequired + item.amount);
    } else {
      unallocated.items.push(item);
      unallocated.monthlyRequired = cents(unallocated.monthlyRequired + item.amount);
    }
  }

  // Calculate credit card obligations (accumulated debt + planned credit expenses) to route to linked parent accounts
  const creditObligationsByParent = new Map<string, number>();
  for (const account of accounts) {
    if (account.type === 'credit') {
      const row = byAccount[account.id];
      const creditDebt = cents(Math.max(0, -account.currentBalance));
      const creditObligation = cents(creditDebt + (row ? row.monthlyRequired : 0));
      if (account.parentAccountId) {
        const parentId = String(account.parentAccountId);
        creditObligationsByParent.set(parentId, cents((creditObligationsByParent.get(parentId) ?? 0) + creditObligation));
      }
    }
  }

  let transferNeeded = 0;
  for (const [id, row] of Object.entries(byAccount)) {
    if (row.isCredit) {
      // Credit cards do not receive direct transfers — their obligation is settled via the parent account
      row.transferNeeded = 0;
    } else {
      const childCreditObligation = creditObligationsByParent.get(id) ?? 0;
      row.transferNeeded = cents(Math.max(0, row.monthlyRequired + childCreditObligation - row.currentBalance));
      transferNeeded = cents(transferNeeded + row.transferNeeded);
    }
  }

  return { monthKey, datedItems: items.filter((item) => item.dayKey), undatedItems: items.filter((item) => !item.dayKey), byAccount, unallocated, totals: { monthlyRequired: cents(expenseItems.reduce((sum, item) => sum + item.amount, 0)), transferNeeded } };
}

export function monthKeyParts(monthKey: string): { year: number; month: number } {
  const [year, month] = monthKey.split('-').map(Number);
  return { year, month };
}

export function formatDayKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Returns recurring dates by effective payment date. A weekend adjustment can
 * move a scheduled date into the adjacent month, so include both boundaries
 * while keeping the selected month as the final source of truth.
 */
export function getEffectiveRecurringDayKeys(
  monthKey: string,
  weekendRule: string | null | undefined,
  getScheduledDays: (year: number, month: number) => number[],
): string[] {
  const { year, month } = monthKeyParts(monthKey);
  const offsets = weekendRule === 'next' || weekendRule === 'previous' ? [-1, 0, 1] : [0];
  const dayKeys = new Set<string>();

  for (const offset of offsets) {
    const scheduledMonth = new Date(year, month - 1 + offset, 1);
    const scheduledYear = scheduledMonth.getFullYear();
    const scheduledMonthNumber = scheduledMonth.getMonth() + 1;
    for (const scheduledDay of getScheduledDays(scheduledYear, scheduledMonthNumber)) {
      const scheduledDate = new Date(scheduledYear, scheduledMonthNumber - 1, scheduledDay);
      const effectiveDate = weekendRule === 'next'
        ? nextBusinessDay(scheduledDate)
        : weekendRule === 'previous'
          ? previousBusinessDay(scheduledDate)
          : scheduledDate;
      const effectiveDayKey = formatDayKey(
        effectiveDate.getFullYear(),
        effectiveDate.getMonth() + 1,
        effectiveDate.getDate(),
      );
      if (effectiveDayKey.startsWith(monthKey)) dayKeys.add(effectiveDayKey);
    }
  }

  return [...dayKeys].sort();
}
