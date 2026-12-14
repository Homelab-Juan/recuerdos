/**
 * Finance API client (M7). Uses the M6 session seam: the HttpOnly
 * cookie authenticates, authedFetch adds the in-memory CSRF token.
 * No user/household IDs are ever sent for authorization — the server
 * derives scope from the session. Mutations are ONLINE-ONLY in M7:
 * nothing here registers with the offline outbox.
 */
import { ApiError, authedFetch } from '../auth/client';

export class FinanceApiError extends ApiError {
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(status, code, message);
    this.name = 'FinanceApiError';
    this.details = details;
  }
}

async function readFinanceError(res: Response): Promise<FinanceApiError> {
  let code = 'internal_error';
  let message = `request failed (HTTP ${res.status})`;
  let details: Record<string, unknown> | undefined;
  try {
    const body = (await res.json()) as {
      code?: unknown;
      message?: unknown;
      details?: Record<string, unknown>;
    };
    if (typeof body.code === 'string') code = body.code;
    if (typeof body.message === 'string') message = body.message;
    if (body.details) details = body.details;
  } catch {
    /* keep defaults */
  }
  return new FinanceApiError(res.status, code, message, details);
}

async function financeJSON<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authedFetch(path, init);
  if (res.status === 401) throw new FinanceApiError(401, 'unauthenticated', 'authentication required');
  if (!res.ok) throw await readFinanceError(res);
  return (await res.json()) as T;
}

function jsonBody(v: unknown, extraHeaders?: Record<string, string>): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(v),
  };
}

export type AccountType = 'checking' | 'savings' | 'cash' | 'credit';
export type Visibility = 'shared' | 'private';
export type TxnType = 'income' | 'expense' | 'transfer_leg' | 'opening' | 'adjustment';

export interface FinanceAccount {
  id: string;
  name: string;
  type: AccountType;
  currencyCode: string;
  visibility: Visibility;
  ownerUserId?: string;
  openingBalanceMinor: number;
  balanceMinor: number;
  archivedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  replayed?: boolean;
  // Credit configuration (M11; credit accounts only). The payment
  // account id/name are present only when the viewer may see that
  // account (paymentAccountVisible).
  creditLimitMinor?: number;
  paymentAccountId?: string;
  paymentAccountVisible?: boolean;
  closingDay?: number;
  paymentDelayDays?: number;
  autoSettle?: boolean;
  outstandingMinor?: number;
  availableCreditMinor?: number;
  usedCreditMinor?: number;
  overLimitMinor?: number;
}

export type StatementStatus = 'awaiting_payment' | 'paid' | 'attention';
export type StatementDisplayStatus =
  | StatementStatus
  | 'payment_due'
  | 'payment_overdue';

export interface FinanceCreditStatement {
  id: string;
  creditAccountId: string;
  periodKey: string;
  nominalCloseDate: string;
  effectiveCloseDate: string;
  scheduledPaymentDate: string;
  paymentAccountId?: string;
  paymentAccountName?: string;
  paymentAccountVisible: boolean;
  openingBalanceMinor: number;
  chargesMinor: number;
  creditsMinor: number;
  amountDueMinor: number;
  status: StatementStatus;
  displayStatus: StatementDisplayStatus;
  settlementTransferId?: string;
  settledAt?: string;
  cutoffTransactionId?: string;
  hasInconsistency: boolean;
  createdAt: string;
  updatedAt: string;
  revision: number;
  replayed?: boolean;
}

export interface FinanceStatementItem {
  transactionId: string;
  amountMinor: number;
  transactionDate: string;
  description: string;
  liveVoided: boolean;
  liveMismatch: boolean;
  liveAmountMinor: number;
}

export interface FinanceStatementCoverage {
  paymentAccountVisible: boolean;
  paymentAccountId?: string;
  paymentAccountName?: string;
  // Absent (not zero) when the payment account is not visible.
  paymentAccountBalanceMinor?: number;
  amountDueMinor: number;
  earlierObligationsMinor: number;
  projectedRemainingMinor?: number;
  shortfallMinor?: number;
}

export interface FinanceManualCandidate {
  transferId: string;
  amountMinor: number;
  transactionDate: string;
  description: string;
}

export interface FinanceStatementDetail {
  statement: FinanceCreditStatement;
  items: FinanceStatementItem[];
  carriedForward: FinanceTransaction[];
  cutoffCandidates: FinanceTransaction[];
  coverage: FinanceStatementCoverage;
  manualCandidates: FinanceManualCandidate[];
  linkedPaymentsMinor: number;
  remainingDueMinor: number;
}

export interface FinanceCreditOverview {
  account: FinanceAccount;
  outstandingMinor: number;
  availableCreditMinor: number;
  usedCreditMinor: number;
  overLimitMinor: number;
  nextCloseDate: string;
  nextScheduledPaymentDate: string;
  unbilledChargesMinor: number;
  unbilledCreditsMinor: number;
  unbilledNetMinor: number;
  latestStatement?: FinanceCreditStatement;
  latestCoverage?: FinanceStatementCoverage;
}

export interface FinanceTransaction {
  id: string;
  accountId: string;
  accountName: string;
  accountVisibility: Visibility;
  type: TxnType;
  amountMinor: number;
  currencyCode: string;
  transactionDate: string;
  description: string;
  payeeId?: string;
  payeeName?: string;
  categoryId?: string;
  categoryName?: string;
  // Present (with type=transfer_leg) only when the caller can see
  // both transfer legs; single-leg rows arrive as plain income/expense.
  transferId?: string;
  counterpartAccountId?: string;
  counterpartAccountName?: string;
  counterpartTransactionId?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  voidedAt?: string | null;
  voidedBy?: string;
  replayed?: boolean;
}

export interface FinanceTransfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  fromAccountName?: string;
  toAccountName?: string;
  amountMinor: number;
  currencyCode: string;
  transactionDate: string;
  description: string;
  fromTransaction?: FinanceTransaction;
  toTransaction?: FinanceTransaction;
  createdAt: string;
  voidedAt?: string | null;
  replayed?: boolean;
}

export interface FinanceCategoryGroup {
  id: string;
  name: string;
  sortOrder: number;
  archivedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface FinanceCategory {
  id: string;
  groupId?: string;
  name: string;
  kind: 'income' | 'expense' | 'both';
  sortOrder: number;
  archivedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface FinancePayee {
  id: string;
  name: string;
  scope: Visibility;
  ownerUserId?: string;
  archivedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface FinanceCategoryTotal {
  categoryId: string;
  categoryName: string;
  kind: string;
  incomeMinor: number;
  expenseMinor: number;
}

export interface FinanceSummary {
  currencyCode: string;
  totalBalanceMinor: number;
  sharedBalanceMinor: number;
  privateBalanceMinor: number;
  incomeMinor: number;
  expenseMinor: number;
  netMinor: number;
  byCategory: FinanceCategoryTotal[];
  recentTransactions: FinanceTransaction[];
}

const BASE = '/api/v1/finance';

export async function listAccounts(includeArchived = false): Promise<FinanceAccount[]> {
  const body = await financeJSON<{ accounts: FinanceAccount[] }>(
    `${BASE}/accounts${includeArchived ? '?archived=true' : ''}`,
  );
  return body.accounts;
}

export interface CreateAccountInput {
  name: string;
  type: AccountType;
  visibility: Visibility;
  openingBalanceMinor?: number;
  creditLimitMinor?: number;
  paymentAccountId?: string;
  closingDay?: number;
  paymentDelayDays?: number;
  autoSettle?: boolean;
}

export async function createAccount(input: CreateAccountInput, idempotencyKey: string): Promise<FinanceAccount> {
  return financeJSON(`${BASE}/accounts`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export interface UpdateAccountInput {
  name?: string;
  creditLimitMinor?: number;
  paymentAccountId?: string;
  closingDay?: number;
  paymentDelayDays?: number;
  autoSettle?: boolean;
  expectedRevision: number;
}

export async function updateAccount(id: string, input: UpdateAccountInput): Promise<FinanceAccount> {
  return financeJSON(`${BASE}/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input),
  });
}

// --- M11 credit statements ---

export async function listCreditStatements(): Promise<FinanceCreditStatement[]> {
  const body = await financeJSON<{ statements: FinanceCreditStatement[] }>(`${BASE}/credit-statements`);
  return body.statements;
}

export async function listAccountStatements(accountId: string): Promise<FinanceCreditStatement[]> {
  const body = await financeJSON<{ statements: FinanceCreditStatement[] }>(
    `${BASE}/credit-accounts/${encodeURIComponent(accountId)}/statements`,
  );
  return body.statements;
}

export async function getCreditStatementDetail(id: string): Promise<FinanceStatementDetail> {
  return financeJSON(`${BASE}/credit-statements/${encodeURIComponent(id)}`);
}

export async function getCreditOverview(accountId: string): Promise<FinanceCreditOverview> {
  return financeJSON(`${BASE}/credit-accounts/${encodeURIComponent(accountId)}/overview`);
}

/** Deterministic reconciliation: generate elapsed statements and
 * attempt due settlements. Idempotent server-side. */
export async function reconcileCredit(accountId?: string): Promise<FinanceCreditStatement[]> {
  const path = accountId
    ? `${BASE}/credit-accounts/${encodeURIComponent(accountId)}/reconcile`
    : `${BASE}/credit/reconcile`;
  const body = await financeJSON<{ statements: FinanceCreditStatement[] }>(path, {
    method: 'POST',
    ...jsonBody({}),
  });
  return body.statements;
}

/** Explicit pay-now / retry. Rejects with FinanceApiError
 * (code insufficient_funds, details.shortfallMinor) when the
 * payment account cannot cover the full amount. */
export async function settleCreditStatement(id: string, idempotencyKey: string): Promise<FinanceCreditStatement> {
  return financeJSON(`${BASE}/credit-statements/${encodeURIComponent(id)}/settle`, {
    method: 'POST',
    ...jsonBody({}, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function adjustStatementCutoff(
  id: string,
  input: { lastIncludedTransactionId: string; expectedRevision: number },
  idempotencyKey: string,
): Promise<FinanceStatementDetail> {
  return financeJSON(`${BASE}/credit-statements/${encodeURIComponent(id)}/cutoff`, {
    method: 'PATCH',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function linkStatementTransfer(
  id: string,
  input: { transferId: string; expectedRevision: number },
  idempotencyKey: string,
): Promise<FinanceCreditStatement> {
  return financeJSON(`${BASE}/credit-statements/${encodeURIComponent(id)}/link-transfer`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function archiveAccount(id: string, expectedRevision: number): Promise<FinanceAccount> {
  return financeJSON(`${BASE}/accounts/${encodeURIComponent(id)}/archive`, {
    method: 'POST',
    ...jsonBody({ expectedRevision }),
  });
}

export interface TxnListParams {
  accountId?: string;
  from?: string;
  to?: string;
  categoryId?: string;
  payeeId?: string;
  type?: string;
  limit?: number;
  cursor?: string;
}

export async function listTransactions(params: TxnListParams = {}): Promise<{
  transactions: FinanceTransaction[];
  nextCursor: string | null;
}> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const suffix = q.toString() ? `?${q.toString()}` : '';
  return financeJSON(`${BASE}/transactions${suffix}`);
}

export async function getTransaction(id: string): Promise<FinanceTransaction> {
  return financeJSON(`${BASE}/transactions/${encodeURIComponent(id)}`);
}

export async function createTransaction(input: {
  id?: string;
  accountId: string;
  type: 'income' | 'expense' | 'adjustment';
  amountMinor: number;
  currencyCode?: string;
  transactionDate: string;
  description?: string;
  payeeId?: string;
  categoryId?: string;
}, idempotencyKey: string): Promise<FinanceTransaction> {
  return financeJSON(`${BASE}/transactions`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function updateTransaction(id: string, input: {
  type?: string;
  amountMinor?: number;
  transactionDate?: string;
  description?: string;
  payeeId?: string | null;
  categoryId?: string | null;
  expectedRevision: number;
}, idempotencyKey: string): Promise<FinanceTransaction> {
  return financeJSON(`${BASE}/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function voidTransaction(
  id: string,
  expectedRevision: number,
  idempotencyKey: string,
): Promise<FinanceTransaction> {
  return financeJSON(`${BASE}/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    ...jsonBody({ expectedRevision }, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function createTransfer(input: {
  id?: string;
  fromAccountId: string;
  toAccountId: string;
  amountMinor: number;
  transactionDate: string;
  description?: string;
}, idempotencyKey: string): Promise<FinanceTransfer> {
  return financeJSON(`${BASE}/transfers`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function listCategories(): Promise<FinanceCategory[]> {
  const body = await financeJSON<{ categories: FinanceCategory[] }>(`${BASE}/categories`);
  return body.categories;
}

export async function createCategory(input: {
  name: string; kind: FinanceCategory['kind']; groupId?: string; sortOrder?: number;
}): Promise<FinanceCategory> {
  return financeJSON(`${BASE}/categories`, { method: 'POST', ...jsonBody(input) });
}

export async function updateCategory(id: string, input: {
  name?: string; kind?: FinanceCategory['kind']; archive?: boolean; expectedRevision: number;
}): Promise<FinanceCategory> {
  return financeJSON(`${BASE}/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input),
  });
}

/** Hard-deletes an ARCHIVED category (server refuses with
 * category_in_use while any transaction references it). */
export async function deleteCategory(id: string, expectedRevision: number): Promise<FinanceCategory> {
  return financeJSON(`${BASE}/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    ...jsonBody({ expectedRevision }),
  });
}

export async function listCategoryGroups(): Promise<FinanceCategoryGroup[]> {
  const body = await financeJSON<{ categoryGroups: FinanceCategoryGroup[] }>(`${BASE}/category-groups`);
  return body.categoryGroups;
}

export async function createCategoryGroup(input: { name: string; sortOrder?: number }): Promise<FinanceCategoryGroup> {
  return financeJSON(`${BASE}/category-groups`, { method: 'POST', ...jsonBody(input) });
}

export async function listPayees(): Promise<FinancePayee[]> {
  const body = await financeJSON<{ payees: FinancePayee[] }>(`${BASE}/payees`);
  return body.payees;
}

export async function createPayee(input: { name: string; scope: Visibility }): Promise<FinancePayee> {
  return financeJSON(`${BASE}/payees`, { method: 'POST', ...jsonBody(input) });
}

export async function updatePayee(id: string, input: {
  name?: string; archive?: boolean; expectedRevision: number;
}): Promise<FinancePayee> {
  return financeJSON(`${BASE}/payees/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input),
  });
}

// --- M12 commitments, occurrences, reconciliation & forecast ---

export type CommitmentKind = 'recurring' | 'installment';
export type CommitmentFrequency =
  | 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'annually';
export type WeekendPolicy = 'keep' | 'next_working_day';
export type CommitmentStatus = 'active' | 'inactive' | 'completed' | 'cancelled';
export type OccurrenceStatus = 'upcoming' | 'paid' | 'skipped' | 'cancelled';
export type OccurrenceDisplayStatus =
  | OccurrenceStatus | 'due' | 'overdue' | 'needs_attention';

export interface FinanceCommitment {
  id: string;
  kind: CommitmentKind;
  name: string;
  description: string;
  categoryId?: string;
  categoryName?: string;
  currencyCode: string;
  visibility: Visibility;
  // Present only when the viewer may see the funding account.
  defaultPaymentAccountId?: string;
  defaultPaymentAccountName?: string;
  defaultPaymentAccountVisible: boolean;
  amountMode: 'fixed' | 'variable';
  defaultAmountMinor?: number;
  frequency: CommitmentFrequency;
  firstDueDate: string;
  endDate?: string;
  totalInstallments?: number;
  weekendPolicy: WeekendPolicy;
  status: CommitmentStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  replayed?: boolean;
}

export interface FinanceOccurrence {
  id: string;
  commitmentId: string;
  commitmentKind: CommitmentKind;
  commitmentName: string;
  categoryId?: string;
  categoryName?: string;
  sequenceNo: number;
  nominalDueDate: string;
  policyAdjustedDate: string;
  dateOverride?: string;
  effectiveDueDate: string;
  weekendPolicy: WeekendPolicy;
  // Absent when the amount is unknown — never €0.
  expectedAmountMinor?: number;
  hasAmountOverride: boolean;
  currencyCode: string;
  paymentAccountId?: string;
  paymentAccountName?: string;
  paymentAccountVisible: boolean;
  paymentAccountAssigned: boolean;
  status: OccurrenceStatus;
  displayStatus: OccurrenceDisplayStatus;
  needsAttention: boolean;
  attentionReasons: string[];
  linkedTransactionId?: string;
  actualAmountMinor?: number;
  actualTransactionDate?: string;
  actualDescription?: string;
  potentialMatch: boolean;
  reconciledAt?: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  replayed?: boolean;
}

export interface FinanceOccurrenceSuggestion {
  transactionId: string;
  accountId: string;
  amountMinor: number;
  transactionDate: string;
  description: string;
  score: number;
  reasons: string[];
}

export type ForecastItemKind = 'recurring' | 'installment' | 'credit_statement';
export type ForecastCoverage = 'covered' | 'partial' | 'uncovered' | 'unknown' | 'unassigned';

export interface FinanceForecastItem {
  kind: ForecastItemKind;
  commitmentId?: string;
  occurrenceId?: string;
  statementId?: string;
  name: string;
  nominalDate: string;
  effectiveDate: string;
  displayStatus: string;
  amountMinor?: number;
  currencyCode: string;
  paymentAccountId?: string;
  paymentAccountName?: string;
  paymentAccountVisible: boolean;
  coverage: ForecastCoverage;
  balanceBeforeMinor?: number;
  balanceAfterMinor?: number;
  potentialMatch: boolean;
}

export interface FinanceForecastAccount {
  accountId: string;
  accountName: string;
  currencyCode: string;
  balanceMinor: number;
  obligationsMinor: number;
  availableMinor: number;
  shortfallMinor: number;
  complete: boolean;
  items: FinanceForecastItem[];
}

export interface FinanceCurrencyTotal {
  currencyCode: string;
  cashMinor: number;
  obligationsMinor: number;
  availableMinor: number;
  complete: boolean;
}

export interface FinanceForecast {
  from: string;
  to: string;
  currencyCode: string;
  complete: boolean;
  cashMinor: number;
  obligationsMinor: number;
  availableMinor: number;
  unknownCount: number;
  unassignedCount: number;
  invisibleCount: number;
  currencyTotals: FinanceCurrencyTotal[];
  accounts: FinanceForecastAccount[];
  unassigned: FinanceForecastItem[];
  items: FinanceForecastItem[];
}

export async function listCommitments(): Promise<FinanceCommitment[]> {
  const body = await financeJSON<{ commitments: FinanceCommitment[] }>(`${BASE}/commitments`);
  return body.commitments;
}

export interface CreateCommitmentInput {
  kind: CommitmentKind;
  name: string;
  description?: string;
  categoryId?: string;
  visibility: Visibility;
  defaultPaymentAccountId?: string;
  amountMode: 'fixed' | 'variable';
  defaultAmountMinor?: number;
  frequency: CommitmentFrequency;
  firstDueDate: string;
  endDate?: string;
  totalInstallments?: number;
  weekendPolicy: WeekendPolicy;
}

export async function createCommitment(
  input: CreateCommitmentInput,
  idempotencyKey: string,
): Promise<FinanceCommitment> {
  return financeJSON(`${BASE}/commitments`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function updateCommitment(
  id: string,
  input: {
    name?: string;
    description?: string;
    categoryId?: string;
    defaultPaymentAccountId?: string;
    amountMode?: 'fixed' | 'variable';
    defaultAmountMinor?: number;
    clearDefaultAmount?: boolean;
    frequency?: CommitmentFrequency;
    firstDueDate?: string;
    endDate?: string;
    clearEndDate?: boolean;
    totalInstallments?: number;
    weekendPolicy?: WeekendPolicy;
    status?: 'active' | 'inactive' | 'cancelled';
    expectedRevision: number;
  },
): Promise<FinanceCommitment> {
  return financeJSON(`${BASE}/commitments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input),
  });
}

export async function listOccurrences(params: {
  commitmentId?: string;
  from?: string;
  to?: string;
} = {}): Promise<FinanceOccurrence[]> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const suffix = q.toString() ? `?${q.toString()}` : '';
  const body = await financeJSON<{ occurrences: FinanceOccurrence[] }>(
    `${BASE}/commitment-occurrences${suffix}`,
  );
  return body.occurrences;
}

export async function getOccurrence(id: string): Promise<FinanceOccurrence> {
  return financeJSON(`${BASE}/commitment-occurrences/${encodeURIComponent(id)}`);
}

export async function getOccurrenceMatches(id: string): Promise<FinanceOccurrenceSuggestion[]> {
  const body = await financeJSON<{ suggestions: FinanceOccurrenceSuggestion[] }>(
    `${BASE}/commitment-occurrences/${encodeURIComponent(id)}/matches`,
  );
  return body.suggestions;
}

export async function updateOccurrence(
  id: string,
  input: {
    expectedDateOverride?: string;
    clearDateOverride?: boolean;
    expectedAmountMinor?: number;
    clearExpectedAmount?: boolean;
    paymentAccountId?: string;
    expectedRevision: number;
  },
): Promise<FinanceOccurrence> {
  return financeJSON(`${BASE}/commitment-occurrences/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody(input),
  });
}

export async function resolveOccurrence(
  id: string,
  input: { action: 'skip' | 'cancel'; expectedRevision: number },
): Promise<FinanceOccurrence> {
  return financeJSON(`${BASE}/commitment-occurrences/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    ...jsonBody(input),
  });
}

export async function linkOccurrenceTransaction(
  id: string,
  input: { transactionId: string; expectedRevision: number },
  idempotencyKey: string,
): Promise<FinanceOccurrence> {
  return financeJSON(`${BASE}/commitment-occurrences/${encodeURIComponent(id)}/link-transaction`, {
    method: 'POST',
    ...jsonBody(input, { 'Idempotency-Key': idempotencyKey }),
  });
}

export async function unlinkOccurrenceTransaction(
  id: string,
  input: { expectedRevision: number },
): Promise<FinanceOccurrence> {
  return financeJSON(`${BASE}/commitment-occurrences/${encodeURIComponent(id)}/unlink-transaction`, {
    method: 'POST',
    ...jsonBody(input),
  });
}

/** Server-authoritative available-to-spend projection. */
export async function getForecast(from?: string, to?: string): Promise<FinanceForecast> {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const suffix = q.toString() ? `?${q.toString()}` : '';
  return financeJSON(`${BASE}/forecast${suffix}`);
}

export async function getSummary(from?: string, to?: string): Promise<FinanceSummary> {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const suffix = q.toString() ? `?${q.toString()}` : '';
  return financeJSON(`${BASE}/summary${suffix}`);
}
