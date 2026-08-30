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

export type FundingCategory = 'checking' | 'savings' | 'investment';

export const DEFAULT_FUNDING_CATEGORY_ORDER: FundingCategory[] = ['checking', 'savings', 'investment'];

export type FundingSourcePreferences = {
  categoryOrder: FundingCategory[];
  accountOrder: Partial<Record<FundingCategory, string[]>>;
  disabledAccountIds: string[];
};

export type SuggestedTransfer = {
  fromAccountId: string;
  fromAccountName: string;
  fromAccountType: string;
  toAccountId: string;
  toAccountName: string;
  amount: number;
};

export type AccountFundingRow = {
  id?: string;
  name: string;
  type?: string;
  monthlyRequired: number;
  currentBalance: number;
  transferNeeded: number;
  parentAccountId?: string;
  parentAccountName?: string;
  isCredit?: boolean;
  creditDebt?: number;
  childCreditObligation?: number;
  items: MonthlyPlannedItem[];
};

export type MonthlyPlanningModel = {
  monthKey: string;
  datedItems: MonthlyPlannedItem[];
  undatedItems: MonthlyPlannedItem[];
  byAccount: Record<string, AccountFundingRow>;
  unallocated: { monthlyRequired: number; items: MonthlyPlannedItem[] };
  totals: { monthlyRequired: number; transferNeeded: number };
  suggestedTransfers?: SuggestedTransfer[];
};

const cents = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;

export function calculateSuggestedTransfers(
  model: MonthlyPlanningModel,
  preferences?: Partial<FundingSourcePreferences>,
): SuggestedTransfer[] {
  const deficitAccounts: { id: string; name: string; needed: number }[] = [];
  for (const [id, row] of Object.entries(model.byAccount)) {
    if (!row.isCredit && row.transferNeeded > 0) {
      deficitAccounts.push({ id, name: row.name, needed: row.transferNeeded });
    }
  }

  if (deficitAccounts.length === 0) return [];

  const disabledSet = new Set(preferences?.disabledAccountIds ?? []);
  const categoryOrder = preferences?.categoryOrder ?? DEFAULT_FUNDING_CATEGORY_ORDER;
  const accountOrderByCategory = preferences?.accountOrder ?? {};

  const surplusAccounts: { id: string; name: string; type: string; available: number }[] = [];
  for (const [id, row] of Object.entries(model.byAccount)) {
    if (row.isCredit || disabledSet.has(id)) continue;
    const available = cents(Math.max(0, row.currentBalance - row.monthlyRequired));
    if (available > 0) {
      surplusAccounts.push({
        id,
        name: row.name,
        type: row.type ?? 'checking',
        available,
      });
    }
  }

  if (surplusAccounts.length === 0) return [];

  surplusAccounts.sort((a, b) => {
    const catA = categoryOrder.indexOf(a.type as FundingCategory);
    const catB = categoryOrder.indexOf(b.type as FundingCategory);
    const orderA = catA === -1 ? 999 : catA;
    const orderB = catB === -1 ? 999 : catB;
    if (orderA !== orderB) return orderA - orderB;

    const list = accountOrderByCategory[a.type as FundingCategory] ?? [];
    const idxA = list.indexOf(a.id);
    const idxB = list.indexOf(b.id);
    const rankA = idxA === -1 ? 999 : idxA;
    const rankB = idxB === -1 ? 999 : idxB;
    if (rankA !== rankB) return rankA - rankB;

    if (b.available !== a.available) return b.available - a.available;
    return a.name.localeCompare(b.name);
  });

  const transfers: SuggestedTransfer[] = [];
  let surplusIdx = 0;

  for (const target of deficitAccounts) {
    let remainingNeeded = target.needed;
    while (remainingNeeded > 0 && surplusIdx < surplusAccounts.length) {
      const source = surplusAccounts[surplusIdx];
      if (source.id === target.id || source.available <= 0) {
        surplusIdx++;
        continue;
      }
      const transferAmount = cents(Math.min(remainingNeeded, source.available));
      if (transferAmount > 0) {
        transfers.push({
          fromAccountId: source.id,
          fromAccountName: source.name,
          fromAccountType: source.type,
          toAccountId: target.id,
          toAccountName: target.name,
          amount: transferAmount,
        });
        source.available = cents(source.available - transferAmount);
        remainingNeeded = cents(remainingNeeded - transferAmount);
      }
      if (source.available <= 0) {
        surplusIdx++;
      }
    }
  }

  return transfers;
}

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
      id: String(account.id),
      name: account.name,
      ...(account.type ? { type: account.type } : {}),
      monthlyRequired: 0,
      currentBalance: account.currentBalance,
      transferNeeded: 0,
      ...(account.parentAccountId ? { parentAccountId: String(account.parentAccountId) } : {}),
      ...(parentAccount ? { parentAccountName: parentAccount.name } : {}),
      ...(isCredit ? { isCredit: true, creditDebt: cents(Math.abs(account.currentBalance)) } : {}),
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
  let totalCreditDebt = 0;
  for (const account of accounts) {
    if (account.type === 'credit') {
      const row = byAccount[account.id];
      const creditDebt = cents(Math.abs(account.currentBalance));
      totalCreditDebt = cents(totalCreditDebt + creditDebt);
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
      row.childCreditObligation = childCreditObligation;
      row.monthlyRequired = cents(row.monthlyRequired + childCreditObligation);
      row.transferNeeded = cents(Math.max(0, row.monthlyRequired - row.currentBalance));
      transferNeeded = cents(transferNeeded + row.transferNeeded);
    }
  }

  return {
    monthKey,
    datedItems: items.filter((item) => item.dayKey),
    undatedItems: items.filter((item) => !item.dayKey),
    byAccount,
    unallocated,
    totals: {
      monthlyRequired: cents(expenseItems.reduce((sum, item) => sum + item.amount, 0) + totalCreditDebt),
      transferNeeded,
    },
  };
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
