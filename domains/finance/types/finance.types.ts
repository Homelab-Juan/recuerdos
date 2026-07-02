import type { Id } from '@/lib/convex/queries';

export type FinanceTransactionKind =
  | 'income'
  | 'expense'
  | 'transfer'
  | 'initial_balance';

export type FinanceScope = 'personal' | 'group' | 'all' | 'shared';

export type FinanceScopeState = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
};

export type FinanceGoal = {
  id: Id<'trackerGoals'>;
  userId: Id<'users'>;
  trackerId?: Id<'health_trackers'>;
  title: string;
  metricKey: string;
  startValue?: number;
  targetValue: number;
  desiredRate?: number;
  unit?: string;
  startDayKey: string;
  estimatedGoalDayKey?: string;
  active: boolean;
  config?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type FinanceGoalProgress = {
  goal?: FinanceGoal;
  currentValue: number;
  targetValue: number;
  remainingValue: number;
  percentComplete: number;
  daysRemaining: number;
};

export type FinanceAccountType = 'checking' | 'savings' | 'investment' | 'credit';

export type FinanceAccount = {
  id: Id<'finance_accounts'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  type: FinanceAccountType;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  isDeleted?: boolean;
  parentAccountId?: Id<'finance_accounts'>;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

export type FinanceCategory = {
  id: Id<'finance_categories'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
};

export type FinanceTransaction = {
  id: Id<'finance_transactions'>;
  parentId?: Id<'finance_transactions'>;
  splitItemId?: Id<'finance_split_items'>;
  isSplitChild?: boolean;
  parentName?: string;
  groupId?: Id<'finance_groups'>;
  dayKey: string;
  occurredAt: number;
  accountId: Id<'finance_accounts'>;
  name?: string;
  amount: number;
  categoryId?: Id<'finance_categories'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'finance_accounts'>;
  loanId?: Id<'finance_loans'>;
  savingId?: Id<'finance_savings'> | Id<'finance_goals'>;
  recurringId?: Id<'finance_recurring'>;
  storeId?: Id<'finance_stores'>;
  splitGroupId?: string;
  splitStatus?: 'draft' | 'final';
  tags?: string[];
  receiptPath?: string;
  pillar?: 'income' | 'expense' | 'savings' | 'investment';
  goalAllocations?: Array<{ ruleId: Id<'finance_budget_rules'>; amount: number; order?: number }>;
  excludeFromBudget?: boolean;
  cycleAttributionStatus?: 'unattributed';
  // Wall-clock time-of-day (HH:mm in device tz). Informational only:
  // the billing-cycle accumulation hook keys off `dayKey`. Drives a
  // small "09:30" chip next to the day in the list view.
  transactionTime?: string;
  /** Account balance immediately after this transaction. */
  runningBalanceAfter?: number;
};

export type FinanceTransactionRowItem = {
  tx: FinanceTransaction;
  categoryName: string;
  accountName: string;
  storeName?: string;
  detail: string;
};

export type FinanceTransactionDayGroup = {
  dayKey: string;
  label: string;
  items: FinanceTransactionRowItem[];
};

export type MonthlySummary = {
  monthKey: string;
  income: number;
  expense: number;
  netBalance: number;
  categories: {
    categoryId: Id<'finance_categories'>;
    parentIds?: Id<'finance_categories'>[];
    name: string;
    total: number;
    isLeaf: boolean;
  }[];
};

export type CategoryPickerCategory = {
  id: Id<'finance_categories'>;
  name: string;
  depth?: number;
  color?: string;
};
