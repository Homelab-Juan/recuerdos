import type { Id } from '@/lib/convex/queries';

export type FinanceTransactionKind =
  | 'income'
  | 'expense'
  | 'transfer'
  | 'loan_payment'
  | 'saving';

export type FinanceScope = 'personal' | 'group' | 'all';

export type FinanceScopeState = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
};

export type FinanceAccountType = 'bank' | 'cash' | 'virtual';

export type FinanceCategoryType = 'income' | 'expense' | 'saving' | 'loan';

export type FinanceAccount = {
  id: Id<'trackerItems'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  type: FinanceAccountType;
  currency: 'EUR';
  initialBalance: number;
  archivedAt?: number;
};

export type FinanceCategory = {
  id: Id<'trackerItems'>;
  groupId?: Id<'finance_groups'>;
  name: string;
  type: FinanceCategoryType;
  parentId?: Id<'trackerItems'>;
  color?: string;
  icon?: string;
  isLeaf: boolean;
};

export type FinanceTransaction = {
  id: Id<'trackerEvents'>;
  groupId?: Id<'finance_groups'>;
  dayKey: string;
  occurredAt: number;
  accountId: Id<'trackerItems'>;
  amount: number;
  categoryId: Id<'trackerItems'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'trackerItems'>;
  loanId?: Id<'trackerItems'>;
  savingId?: Id<'trackerItems'>;
  splitGroupId?: string;
  tags?: string[];
  receiptPath?: string;
};

export type MonthlySummary = {
  monthKey: string;
  income: number;
  expense: number;
  savings: number;
  loanPayments: number;
  netBalance: number;
  categories: Array<{
    categoryId: Id<'trackerItems'>;
    parentId?: Id<'trackerItems'>;
    name: string;
    type: FinanceCategoryType;
    total: number;
    isLeaf: boolean;
  }>;
};
