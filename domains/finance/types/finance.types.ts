import type { Id } from '@/lib/convex/queries';

export type FinanceTransactionKind =
  | 'income'
  | 'expense'
  | 'transfer'
  | 'loan_payment'
  | 'saving'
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

export type FinanceAccountType = 'bank' | 'cash' | 'virtual' | 'saving';

export type FinanceCategoryType = 'income' | 'expense' | 'saving' | 'loan' | 'investment';

export type FinanceAccount = {
  id: Id<'finance_accounts'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  type: FinanceAccountType;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  isDeleted?: boolean;
};

export type FinanceCategory = {
  id: Id<'finance_categories'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  type: FinanceCategoryType;
  parentId?: Id<'finance_categories'>;
  color?: string;
  icon?: string;
  isLeaf: boolean;
  monthlyBudget?: number;
};

export type FinanceTransaction = {
  id: Id<'finance_transactions'>;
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
  savingId?: Id<'finance_savings'>;
  recurringId?: Id<'finance_recurring'>;
  splitGroupId?: string;
  tags?: string[];
  receiptPath?: string;
};

export type FinanceTransactionRowItem = {
  tx: FinanceTransaction;
  categoryName: string;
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
  savings: number;
  loanPayments: number;
  netBalance: number;
  categories: {
    categoryId: Id<'finance_categories'>;
    parentId?: Id<'finance_categories'>;
    name: string;
    type: FinanceCategoryType;
    total: number;
    isLeaf: boolean;
  }[];
};
