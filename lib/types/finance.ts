import type {
  AccountId,
  BudgetId,
  BudgetRuleId,
  CategoryId,
  EmergencyFundAllocationId,
  EmergencyFundId,
  GoalId,
  LoanAmortizationEventId,
  LoanBalanceAdjustmentId,
  LoanId,
  LoanRatePeriodId,
  NotificationId,
  RecurringId,
  SavingId,
  SplitItemId,
  StoreId,
  TransactionId,
  UserId,
  SinkingFundId, SinkingFundFundingId,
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
  id: CategoryId;
  userId: UserId;
  name: string;
  parentIds?: CategoryId[];
  parentId?: CategoryId;
  color?: string;
  icon?: string;
  monthlyBudget?: number;
  isSystem?: boolean;
  createdAt: number;
  updatedAt: number;
};

export type AccountRow = {
  id: AccountId;
  userId: UserId;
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
  source?: string;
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
  isSplit?: boolean;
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

export type RecurringFrequency =
  | "manual"
  | "daily"
  | "weekly"
  | "semiMonthly"
  | "monthly"
  | "intervalMonths"
  | "yearly"
  | "intervalYears";

/** How a due date on a weekend is handled. */
export type WeekendRule = "none" | "next" | "previous";

export type Store = {
  id: StoreId;
  userId: UserId;
  name: string;
  createdAt: number;
  updatedAt: number;
};

export type Loan = {
  userId: UserId;
  accountId?: AccountId;
  categoryId?: CategoryId;
  name: string;
  startDate: string;
  termMonths: number;
  paymentDay: number;
  rateType: "fixed" | "variable" | "mixed";
  mixedFixedMonths?: number;
  initialRate: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
  currentInstallment: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  remainingPrincipal: number;
  originalPrincipal?: number;
  completedAt?: number;
  totalPaid?: number;
  isImport?: boolean;
  importedAsOfDayKey?: string;
  installmentsAlreadyPaid?: number;
  firstInstallmentConsumedAt?: number;
  firstInstallmentOverride?: number;
  hasProrating?: boolean;
  recurringId?: RecurringId;
  counterpartyId?: UserId;
  weekendRule?: WeekendRule;
  createdAt: number;
  updatedAt: number;
};

export type LoanRatePeriod = {
  userId: UserId;
  loanId: LoanId;
  startDate: string;
  rate: number;
  origin: "agreed" | "review";
  createdAt: number;
};

export type LoanAmortizationEvent = {
  userId: UserId;
  loanId: LoanId;
  dayKey: string;
  amount: number;
  type: "partial" | "full";
  strategy: "reduce_installment" | "reduce_term";
  fee: { type: "fixed" | "percentage"; value: number };
  principalTransactionId?: string;
  feeTransactionId?: string;
  createdAt: number;
};

export type LoanBalanceAdjustment = {
  id: LoanBalanceAdjustmentId;
  userId: UserId;
  loanId: LoanId;
  dayKey: string;
  bankBalance: number;
  reason?: string;
  createdAt: number;
  updatedAt: number;
};

export type Recurring = {
  userId: UserId;
  accountId: AccountId;
  categoryId: CategoryId;
  loanId?: LoanId;
  budgetRuleId?: BudgetRuleId;
  name: string;
  amount: number;
  kind: "income" | "expense" | "billing_cycle";
  frequency: RecurringFrequency;
  dayOfMonth: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
  weekendRule?: WeekendRule;
  hour: number;
  activateFromDayKey?: string;
  isActive: boolean;
  cycleStatus?: "open" | "pending_payment" | "closed" | "reopened";
  cycleStartDayKey?: string;
  cycleEndDayKey?: string;
  closingTime?: string;
  timezone?: string;
  cycleLocale?: "es" | "en";
  creditAccountId?: AccountId;
  createdAt: number;
  updatedAt: number;
};

export type Budget = {
  id: BudgetId;
  userId: UserId;
  name: string;
  createdAt: number;
  updatedAt: number;
};

export type BudgetRule = {
  userId: UserId;
  categoryId: CategoryId;
  budgetId?: BudgetId;
  pillar: FinancePillar;
  kind: "fixed" | "goal" | "one_month";
  amount?: number;
  frequency?: RecurringFrequency;
  goalId?: GoalId;
  monthKey?: string;
  monthOfYear?: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
};

export type GoalPurpose = "goal" | "emergency_fund" | "expense_saving";

export type FinanceGoal = {
  id: GoalId;
  userId: UserId;
  name: string;
  pillar: "savings" | "investment";
  categoryId?: CategoryId;
  purpose?: GoalPurpose;
  recurringId?: string;
  targetAmount: number;
  startDayKey: string;
  estimatedGoalDayKey?: string;
  userMonthlyPace?: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
};

export type Saving = {
  userId: UserId;
  name: string;
  targetAmount: number;
  targetDate?: string;
  createdAt: number;
  updatedAt: number;
  totalSaved?: number;
};

export type SplitItem = {
  id: SplitItemId;
  userId: UserId;
  transactionId: TransactionId;
  order: number;
  amount: number;
  categoryId: CategoryId;
  savingId?: GoalId;
  note?: string;
  createdAt: number;
  updatedAt: number;
};

export type LoanNotification = {
  id: NotificationId;
  userId: UserId;
  kind: 'loan_rate_review' | 'loan_rate_overdue';
  loanId: LoanId;
  dayKey: string;
  readAt?: number;
  dismissedAt?: number;
  createdAt: number;
};

export type EmergencyFund = {
  id: EmergencyFundId;
  userId: UserId;
  name: string;
  targetAmount: number;
  totalAllocated: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
};

export type EmergencyFundAllocation = {
  id: EmergencyFundAllocationId;
  userId: UserId;
  emergencyFundId: EmergencyFundId;
  accountId: AccountId;
  amount: number;
  createdAt: number;
  updatedAt: number;
};

export type SinkingFundCadence = 'annual' | 'semi_annual';
export type SinkingFundQuotaMode = 'fixed' | 'due_date';
export type SinkingFund = { id: SinkingFundId; userId: UserId; name: string; amount: number; dueDate: string; cadence: SinkingFundCadence; quotaMode: SinkingFundQuotaMode; accountId: AccountId; categoryId?: CategoryId; isActive: boolean; createdAt: number; updatedAt: number };
export type SinkingFundFunding = { id: SinkingFundFundingId; userId: UserId; sinkingFundId: SinkingFundId; monthKey: string; fundedAmount: number; createdAt: number; updatedAt: number };

/** Value objects shared by the pure sinking-fund calculation boundary. */
export type SinkingFundProgressState = 'unfunded' | 'partial' | 'funded' | 'overfunded';
export type SinkingFundCoverageState = 'covered' | 'partial' | 'uncovered' | 'not_required';

/** Which savings accounts a top-up draws from. */
export type EmergencyFundAccountSelection =
  | { scope: 'all'; accountAmounts?: Record<string, number> }
  | { scope: 'selected'; accountIds: AccountId[]; accountAmounts?: Record<string, number> };

/** A visible savings account with its current balance, for the top-up UI. */
export type EmergencyFundAccountBalance = {
  accountId: AccountId;
  name: string;
  balance: number;
  isShared: boolean;
};

/** Active emergency fund with its per-account allocation history. */
export type EmergencyFundSummary = {
  fund: EmergencyFund | null;
  allocations: EmergencyFundAllocation[];
  availableToAllocate: number;
};

/** Real account totals plus the (virtual) emergency-fund allocation. */
export type WealthTotals = {
  savingsAccountsTotal: number;
  investmentAccountsTotal: number;
  emergencyFundAllocated: number;
};
