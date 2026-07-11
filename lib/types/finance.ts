import type {
  AccountId,
  CategoryId,
  GoalId,
  LoanId,
  RecurringId,
  SavingId,
  StoreId,
  TransactionId,
  UserId,
} from "./branded";

export type TransactionKind = "income" | "expense" | "transfer" | "initial_balance";

export type AccountType = "checking" | "savings" | "investment" | "credit";

export type FinancePillar = "income" | "expense" | "savings" | "investment";

export type GoalAllocation = {
  ruleId: string;
  amount: number;
  order?: number;
};

export type Transaction = {
  userId: UserId;
  accountId: AccountId;
  name?: string;
  amount: number;
  categoryId?: CategoryId;
  kind: TransactionKind;
  toAccountId?: AccountId;
  loanId?: LoanId;
  loanAmortizationEventId?: string;
  savingId?: SavingId | GoalId;
  recurringId?: RecurringId;
  storeId?: StoreId;
  splitGroupId?: string;
  splitStatus?: "draft" | "final";
  pillar?: FinancePillar;
  isSplit?: boolean;
  goalAllocations?: GoalAllocation[];
  externalRef?: string;
  participants?: Array<{ userId: UserId; share: number }>;
  tags?: string[];
  receiptPath?: string;
  occurredAt: number;
  dayKey: string;
  transactionTime?: string;
  source?: string;
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
  excludeFromBudget?: boolean;
  creditCardPaymentCreditAccountId?: AccountId;
  cycleAttributionStatus?: "unattributed";
};

export type Account = {
  userId: UserId;
  name: string;
  type: AccountType;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  isDeleted: boolean;
  createdAt: number;
  updatedAt: number;
  parentAccountId?: AccountId;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

export type Category = {
  userId: UserId;
  name: string;
  parentIds?: CategoryId[];
  parentId?: CategoryId;
  color?: string;
  icon?: string;
  monthlyBudget?: number;
  isSystem?: boolean;
  isDeleted: boolean;
  createdAt: number;
  updatedAt: number;
};

export type AccountRow = {
  id: AccountId;
  name: string;
  type: AccountType;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  parentAccountId?: AccountId;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

export type TransactionRow = {
  id: TransactionId;
  parentId: TransactionId;
  splitItemId?: string;
  isSplitChild: boolean;
  occurredAt: number;
  dayKey: string;
  accountId: AccountId;
  toAccountId?: AccountId;
  amount: number;
  categoryId?: CategoryId;
  kind: TransactionKind;
  pillar?: FinancePillar;
  parentName?: string;
  name?: string;
  storeId?: StoreId;
  loanId?: LoanId;
  savingId?: GoalId | SavingId;
  recurringId?: RecurringId;
  splitGroupId?: string;
  splitStatus?: "draft" | "final";
  goalAllocations?: GoalAllocation[];
  excludeFromBudget?: boolean;
  cycleAttributionStatus?: "unattributed";
  transactionTime?: string;
  runningBalanceAfter?: number;
};

export type CategoryRow = {
  id: CategoryId;
  name: string;
  parentIds?: CategoryId[];
  color?: string;
  icon?: string;
  userId: UserId;
  isLeaf: boolean;
};
