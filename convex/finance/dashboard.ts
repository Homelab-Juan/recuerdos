import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getFinanceAccounts } from "./accounts";
import { getFinanceCategories } from "./categories";
import { getFinanceLoans } from "./loans";
import { getFinanceRecurring, getMonthlyAmount } from "./recurring";
import { getFinanceSavings } from "./savings";
import { getUserGroupIds, normalizeScopeArgs, getScopedRows, type ScopeArgs, type FinanceScope } from "./scope";
import { loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedVisibility";
import { getMonthRange } from "./transactionHelpers";
import { isDraftSplit } from "./transactionHelpers";
import {
  listFinanceTransactionsInMonth,
  listAllFinanceTransactions,
  type FinanceTransactionKind,
} from "./transactions";

// ── Helpers ───────────────────────────────────────────────────────────────

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error("monthKey invalido");
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) throw new Error("monthKey invalido");
  return { year, month };
}

function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getDayRange(dayKey: string): { startMs: number; endMsExclusive: number } {
  const [year, month, day] = dayKey.split("-").map(Number);
  return {
    startMs: Date.UTC(year, month - 1, day, 0, 0, 0, 0),
    endMsExclusive: Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0),
  };
}

function getMonthEndDayKey(dayKey: string): string {
  const [year, month] = dayKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1, 0, 0, 0, 0, 0)).getUTCDate();
  return `${dayKey.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;
}

/**
 * Build category hierarchy with rolled-up totals. Mirrors the original
 * groupTotalsByCategory logic.
 */
export function groupTotalsByCategory(
  categories: Doc<"finance_categories">[],
  baseTotals: Map<Id<"finance_categories">, number>,
): {
  rows: {
    categoryId: Id<"finance_categories">;
    parentIds?: Id<"finance_categories">[];
    name: string;
    total: number;
    isLeaf: boolean;
  }[];
} {
  const categoryMap = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
  const childrenMap = new Map<Id<"finance_categories">, Id<"finance_categories">[]>();
  for (const category of categories) {
    categoryMap.set(category._id, category);
    for (const parentId of category.parentIds ?? []) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(category._id);
      childrenMap.set(parentId, list);
    }
  }

  const totals = new Map<Id<"finance_categories">, number>(baseTotals);
  const nodesByDepth = [...categories].sort((a, b) => {
    const depthOf = (item: Doc<"finance_categories">, visited = new Set<Id<"finance_categories">>()): number => {
      const parentIds = item.parentIds ?? [];
      if (parentIds.length === 0) return 0;
      if (visited.has(item._id)) return 0;
      visited.add(item._id);
      let maxDepth = 0;
      for (const parentId of parentIds) {
        const parent = categoryMap.get(parentId);
        if (parent) {
          maxDepth = Math.max(maxDepth, depthOf(parent, visited) + 1);
        }
      }
      return maxDepth;
    };
    return depthOf(b) - depthOf(a);
  });

  for (const node of nodesByDepth) {
    for (const parentId of node.parentIds ?? []) {
      const current = totals.get(parentId) ?? 0;
      totals.set(parentId, current + (totals.get(node._id) ?? 0));
    }
  }

  const rows = categories.map((category) => {
    const isLeaf = (childrenMap.get(category._id) ?? []).length === 0;
    return {
      categoryId: category._id,
      ...(category.parentIds?.length ? { parentIds: category.parentIds } : {}),
      name: category.name,
      total: totals.get(category._id) ?? 0,
      isLeaf,
    };
  });

  rows.sort((a, b) => b.total - a.total);
  return { rows };
}

export function applyTransactionToAccountBalance(
  tx: {
    kind: FinanceTransactionKind;
    accountId: Id<"finance_accounts">;
    toAccountId?: Id<"finance_accounts">;
    amount: number;
  },
  accountId: Id<"finance_accounts">,
): number {
  if (tx.kind === "transfer") {
    if (tx.accountId === accountId) return -tx.amount;
    if (tx.toAccountId === accountId) return tx.amount;
    return 0;
  }
  if (tx.kind === "initial_balance") {
    if (tx.accountId !== accountId) return 0;
    return tx.amount;
  }
  if (tx.accountId !== accountId) return 0;
  if (tx.kind === "income") return tx.amount;
  return -tx.amount;
}

export function buildMovementByAccount(
  txs: ReadonlyArray<{
    kind: FinanceTransactionKind;
    accountId: Id<"finance_accounts">;
    toAccountId?: Id<"finance_accounts">;
    amount: number;
  }>,
): Map<Id<"finance_accounts">, number> {
  const movement = new Map<Id<"finance_accounts">, number>();
  for (const tx of txs) {
    if (tx.kind === "transfer") {
      movement.set(tx.accountId, (movement.get(tx.accountId) ?? 0) - tx.amount);
      if (tx.toAccountId) {
        movement.set(tx.toAccountId, (movement.get(tx.toAccountId) ?? 0) + tx.amount);
      }
      continue;
    }
    const delta = tx.kind === "expense" ? -tx.amount : tx.amount;
    movement.set(tx.accountId, (movement.get(tx.accountId) ?? 0) + delta);
  }
  return movement;
}

function incrementDayKey(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ── Load ledger once ──────────────────────────────────────────────────────

async function loadMovementByAccount(
  ctx: QueryCtx,
  accountIds: ReadonlyArray<Id<"finance_accounts">>,
): Promise<Map<Id<"finance_accounts">, number>> {
  const movement = new Map<Id<"finance_accounts">, number>();
  if (accountIds.length === 0) return movement;
  const rows = await Promise.all(
    accountIds.map((accountId) =>
      ctx.db
        .query("finance_account_balances")
        .withIndex("by_account", (q) => q.eq("accountId", accountId))
        .unique(),
    ),
  );
  for (const row of rows) {
    if (row) movement.set(row.accountId, row.movement);
  }
  return movement;
}

// ── Build dashboard response from a monthly summary + entity docs ─────────

type SummaryDoc = Doc<"finance_monthly_summaries">;

type DashboardEntities = {
  categories: Doc<"finance_categories">[];
  accountDocs: Doc<"finance_accounts">[];
  loanDocs: Doc<"finance_loans">[];
  savingDocs: Doc<"finance_savings">[];
  recurringDocs: Doc<"finance_recurring">[];
};

async function loadDashboardEntities(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<DashboardEntities> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);

  const [categories, accountDocs, loanDocs, savingDocs, recurringDocs] =
    await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots),
      getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots),
      getFinanceLoans(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots),
      getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
      getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots),
    ]);
  return { categories, accountDocs, loanDocs, savingDocs, recurringDocs };
}

function computeCategoriesFromSummary(
  categories: Doc<"finance_categories">[],
  summary: SummaryDoc | null,
) {
  const baseTotals = new Map<Id<"finance_categories">, number>();
  if (summary) {
    for (const ct of summary.categoryTotals) {
      baseTotals.set(ct.categoryId, ct.amount);
    }
  }
  return groupTotalsByCategory(categories, baseTotals).rows;
}

type SummaryTotals = {
  income: number;
  expense: number;
  creditExpense: number;
  netBalance: number;
};

function extractTotals(summary: SummaryDoc | null): SummaryTotals {
  return {
    income: summary?.income ?? 0,
    expense: summary?.expense ?? 0,
    creditExpense: summary?.creditExpense ?? 0,
    netBalance: summary?.netBalance ?? 0,
  };
}

function buildAccountRows(
  accountDocs: Doc<"finance_accounts">[],
  movementByAccount: Map<Id<"finance_accounts">, number>,
) {
  const activeAccounts = accountDocs.filter((a) => !a.isDeleted);
  return activeAccounts.map((account) => {
    const movement = movementByAccount.get(account._id) ?? 0;
    return {
      accountId: account._id,
      userId: account.userId,
      name: account.name,
      type: account.type,
      currency: account.currency,
      initialBalance: account.initialBalance,
      movement,
      balance: account.initialBalance + movement,
      parentAccountId: account.parentAccountId,
      creditLimit: account.creditLimit,
      paymentDay: account.paymentDay,
      resetDay: account.resetDay,
      installmentMonths: account.installmentMonths,
      interestRate: account.interestRate,
      closingTime: account.closingTime,
      timezone: account.timezone,
    };
  });
}

function buildAccountsPayload(accountRows: ReturnType<typeof buildAccountRows>) {
  const netWorth = accountRows.reduce((sum, r) => sum + r.balance, 0);
  const checkingBalance = accountRows
    .filter((r) => r.type === "checking")
    .reduce((sum, r) => sum + r.balance, 0);
  const savingsBalance = accountRows
    .filter((r) => r.type === "savings")
    .reduce((sum, r) => sum + r.balance, 0);
  const investmentBalance = accountRows
    .filter((r) => r.type === "investment")
    .reduce((sum, r) => sum + r.balance, 0);
  const creditBalance = accountRows
    .filter((r) => r.type === "credit")
    .reduce((sum, r) => sum + r.balance, 0);

  return {
    currency: "EUR" as const,
    netWorth,
    checkingBalance,
    checkingMinusCreditBalance: checkingBalance + creditBalance,
    savingsBalance,
    investmentBalance,
    accounts: accountRows,
  };
}

function buildLoansPayload(activeLoanDocs: Doc<"finance_loans">[]) {
  return {
    currency: "EUR" as const,
    loans: activeLoanDocs.map((loan) => {
      const totalPaid = loan.totalPaid ?? 0;
      const originalPrincipal = loan.remainingPrincipal + totalPaid;
      return {
        loanId: loan._id,
        name: loan.name,
        principal: originalPrincipal,
        interestRate: loan.initialRate,
        termMonths: loan.termMonths,
        startDate: loan.startDate,
        type: loan.rateType,
        totalPaid,
        remainingPrincipal: loan.remainingPrincipal,
        progress: originalPrincipal <= 0 ? 0 : Math.min(totalPaid / originalPrincipal, 1),
      };
    }),
  };
}

function buildSavingsPayload(activeSavingDocs: Doc<"finance_savings">[]) {
  return activeSavingDocs.map((saving) => {
    const totalSaved = saving.totalSaved ?? 0;
    return {
      savingId: saving._id,
      name: saving.name,
      targetAmount: saving.targetAmount,
      targetDate: saving.targetDate,
      totalSaved,
      remaining: Math.max(saving.targetAmount - totalSaved, 0),
      progress: saving.targetAmount > 0 ? Math.min(totalSaved / saving.targetAmount, 1) : 0,
    };
  });
}

function computeLoansSummary(activeLoanDocs: Doc<"finance_loans">[]) {
  const totalRemaining = activeLoanDocs.reduce(
    (sum, loan) => sum + Math.max(loan.remainingPrincipal, 0),
    0,
  );
  const totalMonthlyPayment = activeLoanDocs.reduce(
    (sum, loan) => sum + loan.currentInstallment,
    0,
  );
  return { totalRemaining, totalMonthlyPayment };
}

type RecurringEffectiveInput = {
  nonLoanRecurring: Doc<"finance_recurring">[];
  allRecurring: Doc<"finance_recurring">[];
  paidRecurringIds: Set<Id<"finance_recurring">>;
  paidRecurringTotals: Map<Id<"finance_recurring">, number>;
};

function computeRecurringSummary(input: RecurringEffectiveInput) {
  const { nonLoanRecurring, allRecurring, paidRecurringIds, paidRecurringTotals } = input;

  const budget = nonLoanRecurring.reduce((sum, r) => sum + getMonthlyAmount(r), 0);
  let recurringActual = 0;
  for (const r of nonLoanRecurring) {
    if (paidRecurringIds.has(r._id)) {
      recurringActual += paidRecurringTotals.get(r._id) ?? 0;
    }
  }
  let recurringEffectiveCost = 0;
  for (const r of nonLoanRecurring) {
    const actual = paidRecurringTotals.get(r._id);
    recurringEffectiveCost += actual !== undefined ? actual : getMonthlyAmount(r);
  }

  return { budget, actual: recurringActual, effectiveCost: recurringEffectiveCost };
}

function computeEffective(
  totals: SummaryTotals,
  recurringDocs: Doc<"finance_recurring">[],
  activeLoans: Doc<"finance_loans">[],
  paidRecurringIds: Set<Id<"finance_recurring">>,
  paidLoanIds: Set<Id<"finance_loans">>,
  paidRecurringTotals: Map<Id<"finance_recurring">, number>,
) {
  const loansTotalMonthlyPayment = activeLoans.reduce(
    (sum, loan) => sum + loan.currentInstallment,
    0,
  );

  const recurringInput: RecurringEffectiveInput = {
    nonLoanRecurring: recurringDocs.filter(
      (r) => !r.loanId && !r.isDeleted && r.isActive && r.kind !== "income",
    ),
    allRecurring: recurringDocs,
    paidRecurringIds,
    paidRecurringTotals,
  };
  const recurringSummary = computeRecurringSummary(recurringInput);
  const effectiveFijos = recurringSummary.effectiveCost + loansTotalMonthlyPayment;

  let effectiveIncome = totals.income;
  let effectiveExpense = totals.expense;

  for (const r of recurringDocs) {
    if (r.isDeleted || !r.isActive) continue;
    if (r.loanId) continue;
    if (paidRecurringIds.has(r._id)) continue;
    const monthly = getMonthlyAmount(r);
    if (r.kind === "income") effectiveIncome += monthly;
    if (r.kind === "expense") effectiveExpense += monthly;
  }
  for (const loan of activeLoans) {
    if (!paidLoanIds.has(loan._id)) effectiveExpense += loan.currentInstallment;
  }

  return {
    effectiveIncome,
    effectiveExpense,
    effectiveFijos,
    effectiveNetBalance: effectiveIncome - effectiveExpense,
    recurringSummary,
  };
}

// ── Summarize month transactions for as-of computation ─────────────────────

type MonthTxSummary = {
  income: number;
  expense: number;
  creditExpense: number;
  baseTotals: Map<Id<"finance_categories">, number>;
  paidRecurringIds: Set<Id<"finance_recurring">>;
  paidLoanIds: Set<Id<"finance_loans">>;
  paidRecurringTotals: Map<Id<"finance_recurring">, number>;
  recurringTxTotals: Map<Id<"finance_recurring">, number>;
};

function summarizeTransactions(
  txs: ReadonlyArray<Doc<"finance_transactions">>,
  accountTypeMap: Map<Id<"finance_accounts">, string>,
): MonthTxSummary {
  let income = 0;
  let expense = 0;
  let creditExpense = 0;
  const baseTotals = new Map<Id<"finance_categories">, number>();
  const paidRecurringIds = new Set<Id<"finance_recurring">>();
  const paidLoanIds = new Set<Id<"finance_loans">>();
  const paidRecurringTotals = new Map<Id<"finance_recurring">, number>();
  const recurringTxTotals = new Map<Id<"finance_recurring">, number>();

  for (const tx of txs) {
    if (tx.excludeFromBudget) continue;
    if (tx.kind === "transfer" || tx.kind === "initial_balance") continue;
    if (tx.kind === "income") income += tx.amount;
    if (tx.kind === "expense") {
      const aType = accountTypeMap.get(tx.accountId);
      if (aType === "credit") {
        creditExpense += tx.amount;
      } else {
        expense += tx.amount;
      }
    }
    if (tx.categoryId) {
      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }
    if (tx.recurringId) {
      recurringTxTotals.set(tx.recurringId, (recurringTxTotals.get(tx.recurringId) ?? 0) + tx.amount);
    }
    if (tx.recurringId && !isDraftSplit(tx)) {
      paidRecurringIds.add(tx.recurringId);
      paidRecurringTotals.set(tx.recurringId, (paidRecurringTotals.get(tx.recurringId) ?? 0) + tx.amount);
    }
    if (tx.kind === "expense" && tx.loanId && !isDraftSplit(tx)) {
      paidLoanIds.add(tx.loanId);
    }
  }

  return {
    income,
    expense,
    creditExpense,
    baseTotals,
    paidRecurringIds,
    paidLoanIds,
    paidRecurringTotals,
    recurringTxTotals,
  };
}

// ── Summary from monthly summary doc (past months or current month end) ────

function buildSummaryFromDoc(
  summary: SummaryDoc | null,
  categories: Doc<"finance_categories">[],
): {
  categories: ReturnType<typeof computeCategoriesFromSummary>;
} & SummaryTotals {
  const totals = extractTotals(summary);
  return {
    ...totals,
    categories: computeCategoriesFromSummary(categories, summary),
  };
}

// ── Summary from transactions (current month as-of) ───────────────────────

function buildSummaryFromTransactions(
  txs: ReadonlyArray<Doc<"finance_transactions">>,
  accountTypeMap: Map<Id<"finance_accounts">, string>,
  categories: Doc<"finance_categories">[],
) {
  const txSummary = summarizeTransactions(txs, accountTypeMap);
  const income = txSummary.income;
  const expense = txSummary.expense;
  const creditExpense = txSummary.creditExpense;
  const netBalance = income - expense;

  return {
    income,
    expense,
    creditExpense,
    netBalance,
    categories: groupTotalsByCategory(categories, txSummary.baseTotals).rows,
    _paidRecurringIds: txSummary.paidRecurringIds,
    _paidLoanIds: txSummary.paidLoanIds,
    _paidRecurringTotals: txSummary.paidRecurringTotals,
    _recurringTxTotals: txSummary.recurringTxTotals,
  };
}

// ── Determine if a month is complete (past) ────────────────────────────────

function isMonthComplete(monthKey: string): boolean {
  const today = new Date();
  const currentMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}`;
  return monthKey < currentMonth;
}

function isEndOfMonth(dayKey: string): boolean {
  const [year, month, day] = dayKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0)).getUTCDate();
  return day === lastDay;
}

function getEndOfMonthDayKey(dayKey: string): string {
  const [year, month] = dayKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0)).getUTCDate();
  return `${dayKey.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;
}

// ── Shared: load monthly summary ────────────────────────────────────────────

async function loadSummary(
  ctx: QueryCtx,
  userId: Id<"users">,
  monthKey: string,
): Promise<SummaryDoc | null> {
  return await ctx.db
    .query("finance_monthly_summaries")
    .withIndex("by_userId_monthKey", (q) =>
      q.eq("userId", userId).eq("monthKey", monthKey),
    )
    .unique();
}

// ── Shared: load all-month transactions (for as-of adjustments) ────────────

async function loadFullMonthTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
): Promise<Doc<"finance_transactions">[]> {
  const normalized = normalizeScopeArgs(scopeArgs);
  const range = getMonthRange(monthKey);

  const docs = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    normalized,
    () =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_user_time", (q) =>
          q
            .eq("userId", userId)
            .gte("occurredAt", range.startMs)
            .lt("occurredAt", range.endMsExclusive),
        )
        .take(300),
    (groupId) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_group_time", (q) =>
          q
            .eq("groupId", groupId)
            .gte("occurredAt", range.startMs)
            .lt("occurredAt", range.endMsExclusive),
        )
        .take(300),
  );

  return docs.filter((d) => !d.deletedAt).filter((d) => !isDraftSplit(d));
}

// ── Shared: compute post-day adjustments from full-month transactions ──────

function computePostDayAdjustments(
  allMonthTxs: Doc<"finance_transactions">[],
  dayKey: string,
  accountIds: Id<"finance_accounts">[],
): {
  postDayTxs: Doc<"finance_transactions">[];
  postDayMovements: Map<Id<"finance_accounts">, number>;
  postDayLoanPayments: Map<Id<"finance_loans">, number>;
  postDaySavingContribs: Map<string, number>;
} {
  const postDayKey = incrementDayKey(dayKey);
  const postDayTxs = allMonthTxs.filter((tx) => tx.dayKey >= postDayKey);

  const postDayMovements = new Map<Id<"finance_accounts">, number>();
  for (const accountId of accountIds) {
    let sum = 0;
    for (const tx of postDayTxs) {
      sum += applyTransactionToAccountBalance(tx, accountId);
    }
    if (sum !== 0) postDayMovements.set(accountId, sum);
  }

  const postDayLoanPayments = new Map<Id<"finance_loans">, number>();
  for (const tx of postDayTxs) {
    if (tx.kind === "expense" && tx.loanId && !isDraftSplit(tx)) {
      postDayLoanPayments.set(tx.loanId, (postDayLoanPayments.get(tx.loanId) ?? 0) + tx.amount);
    }
  }

  const postDaySavingContribs = new Map<string, number>();
  for (const tx of postDayTxs) {
    if (tx.kind === "expense" && tx.savingId && tx.isSplit !== true && !isDraftSplit(tx)) {
      const key = tx.savingId as unknown as string;
      postDaySavingContribs.set(key, (postDaySavingContribs.get(key) ?? 0) + tx.amount);
    }
  }

  return { postDayTxs, postDayMovements, postDayLoanPayments, postDaySavingContribs };
}

// ── Reconstruct dashboard payload (shared by both query paths) ────────────

type SummarySection = {
  monthKey: string;
  income: number;
  expense: number;
  creditExpense: number;
  netBalance: number;
  categories: ReturnType<typeof computeCategoriesFromSummary>;
  effectiveIncome: number;
  effectiveExpense: number;
  effectiveFijos: number;
  effectiveNetBalance: number;
};

function buildDashboardResponse(
  monthKey: string,
  dayKey: string | undefined,
  summary: SummarySection,
  entity: DashboardEntities,
  movementByAccount: Map<Id<"finance_accounts">, number>,
  loansSummary: { totalRemaining: number; totalMonthlyPayment: number },
  recurringSummary: { budget: number; actual: number; effectiveCost: number },
  todayExpenses = 0,
  selectedDayExpenses = 0,
) {
  const payload = buildEntityPayload(entity, movementByAccount, loansSummary, recurringSummary);
  return {
    ...(dayKey ? { dayKey } : {}),
    monthKey,
    summary,
    ...payload,
    todayExpenses,
    selectedDayExpenses,
  };
}

function buildEntityPayload(
  entity: DashboardEntities,
  movementByAccount: Map<Id<"finance_accounts">, number>,
  loansSummary: { totalRemaining: number; totalMonthlyPayment: number },
  recurringSummary: { budget: number; actual: number; effectiveCost: number },
) {
  const activeLoanDocs = entity.loanDocs.filter((l) => !l.isDeleted);
  const activeSavingDocs = entity.savingDocs.filter((s) => !s.isDeleted);
  const accountRows = buildAccountRows(entity.accountDocs, movementByAccount);

  return {
    accounts: buildAccountsPayload(accountRows),
    loans: buildLoansPayload(activeLoanDocs),
    savings: buildSavingsPayload(activeSavingDocs),
    loansSummary,
    recurringSummary,
  };
}

function makeSummarySection(
  monthKey: string,
  totals: SummaryTotals,
  categories: ReturnType<typeof computeCategoriesFromSummary>,
  effective: ReturnType<typeof computeEffective>,
): SummarySection {
  return {
    monthKey,
    ...totals,
    categories,
    effectiveIncome: effective.effectiveIncome,
    effectiveExpense: effective.effectiveExpense,
    effectiveFijos: effective.effectiveFijos,
    effectiveNetBalance: effective.effectiveNetBalance,
  };
}

function computeDayExpenses(
  allMonthTxs: Doc<"finance_transactions">[],
  todayKey: string,
  selectedDayKey: string,
): { todayExpenses: number; selectedDayExpenses: number } {
  let todayExpenses = 0;
  let selectedDayExpenses = 0;
  for (const tx of allMonthTxs) {
    if (tx.kind !== "expense" || tx.excludeFromBudget) continue;
    if (tx.dayKey === todayKey) todayExpenses += tx.amount;
    if (tx.dayKey === selectedDayKey) selectedDayExpenses += tx.amount;
  }
  return { todayExpenses, selectedDayExpenses };
}

// =========================================================================
// ── QUERIES ──────────────────────────────────────────────────────────────
// =========================================================================

export const getMonthlySummary = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return { monthKey: args.monthKey, income: 0, expense: 0, creditExpense: 0, netBalance: 0, categories: [] };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, summary] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      loadSummary(ctx, userId, args.monthKey),
    ]);

    return {
      monthKey: args.monthKey,
      ...buildSummaryFromDoc(summary, categories),
    };
  },
});

export const getCategoryBreakdown = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    parentCategoryId: v.optional(v.id("finance_categories")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return { monthKey: args.monthKey, rows: [] };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, summary] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      loadSummary(ctx, userId, args.monthKey),
    ]);

    const baseTotals = new Map<Id<"finance_categories">, number>();
    if (summary) {
      for (const ct of summary.categoryTotals) {
        baseTotals.set(ct.categoryId, ct.amount);
      }
    }

    const rollups = groupTotalsByCategory(categories, baseTotals).rows;
    const rollupByCategory = new Map<Id<"finance_categories">, number>();
    for (const row of rollups) {
      rollupByCategory.set(row.categoryId, row.total);
    }

    const children = args.parentCategoryId
      ? categories.filter((cat) => cat.parentIds?.includes(args.parentCategoryId!))
      : categories;

    return children.map((category) => {
      const hasChildren = categories.some((candidate) => candidate.parentIds?.includes(category._id));
      return {
        categoryId: category._id,
        parentIds: category.parentIds,
        name: category.name,
        total: rollupByCategory.get(category._id) ?? 0,
        hasChildren,
        canDrillDown: hasChildren,
      };
    });
  },
});

export const getAccountBalances = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return { currency: "EUR", netWorth: 0, accounts: [] };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const accounts = await getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs);
    const activeAccounts = accounts.filter((item) => !item.isDeleted);
    const movementByAccount = await loadMovementByAccount(
      ctx,
      activeAccounts.map((a) => a._id),
    );

    const rows = activeAccounts.map((account) => {
      const movement = movementByAccount.get(account._id) ?? 0;
      return {
        accountId: account._id,
        userId: account.userId,
        name: account.name,
        type: account.type,
        currency: account.currency,
        initialBalance: account.initialBalance,
        movement,
        balance: account.initialBalance + movement,
        parentAccountId: account.parentAccountId,
        creditLimit: account.creditLimit,
        paymentDay: account.paymentDay,
        resetDay: account.resetDay,
        installmentMonths: account.installmentMonths,
        interestRate: account.interestRate,
        closingTime: account.closingTime,
        timezone: account.timezone,
      };
    });

    const netWorth = rows.reduce((sum, row) => sum + row.balance, 0);
    return { currency: "EUR", netWorth, accounts: rows };
  },
});

export const getFinanceDashboard = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return emptyDashboardResponse(args.monthKey);
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [summary, entity] = await Promise.all([
      loadSummary(ctx, userId, args.monthKey),
      loadDashboardEntities(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const activeLoanDocs = entity.loanDocs.filter((l) => !l.isDeleted);
    const activeAccountIds = entity.accountDocs.filter((a) => !a.isDeleted).map((a) => a._id);

    const [movementByAccount] = await Promise.all([
      loadMovementByAccount(ctx, activeAccountIds),
    ]);

    const summarySection = buildSummaryFromDoc(summary, entity.categories);

    // Paid sets from the monthly summary's recurring/loan arrays
    const paidRecurringIds = new Set<Id<"finance_recurring">>();
    const paidLoanIds = new Set<Id<"finance_loans">>();
    const paidRecurringTotals = new Map<Id<"finance_recurring">, number>();
    if (summary) {
      for (const r of summary.recurringTransactions) {
        paidRecurringIds.add(r.recurringId);
        paidRecurringTotals.set(r.recurringId, r.amount);
      }
      for (const lp of summary.loanPayments) {
        paidLoanIds.add(lp.loanId);
      }
    }

    const effective = computeEffective(
      summarySection,
      entity.recurringDocs,
      activeLoanDocs,
      paidRecurringIds,
      paidLoanIds,
      paidRecurringTotals,
    );

    const fullSummary = makeSummarySection(args.monthKey, summarySection, summarySection.categories, effective);
    const loansSummary = computeLoansSummary(activeLoanDocs);

    return buildDashboardResponse(args.monthKey, undefined, fullSummary, entity, movementByAccount, loansSummary, effective.recurringSummary);
  },
});

export const getFinanceDashboardAsOf = query({
  args: {
    dayKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return emptyAsOfDashboardResponse(args.dayKey);
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const monthKey = args.dayKey.slice(0, 7);
    parseMonthKey(monthKey);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const entity = await loadDashboardEntities(ctx, userId, userGroupIds, scopeArgs);
    const activeLoanDocs = entity.loanDocs.filter((l) => !l.isDeleted);
    const activeAccountIds = entity.accountDocs.filter((a) => !a.isDeleted).map((a) => a._id);

    // Build accountTypeMap for creditExpense computation
    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const a of entity.accountDocs) {
      accountTypeMap.set(a._id, a.type);
    }

    const monthComplete = isMonthComplete(monthKey);
    const atEndOfMonth = isEndOfMonth(args.dayKey);

    // ── Case 1: Month is complete (past) OR at end of month ───────────
    // Use the frozen summary + load transactions for day-expense computation.
    if (monthComplete || atEndOfMonth) {
      const [summary, movementByAccount, allMonthTxs] = await Promise.all([
        loadSummary(ctx, userId, monthKey),
        loadMovementByAccount(ctx, activeAccountIds),
        loadFullMonthTransactions(ctx, userId, userGroupIds, scopeArgs, monthKey),
      ]);

      const summarySection = buildSummaryFromDoc(summary, entity.categories);

      const paidRecurringIds = new Set<Id<"finance_recurring">>();
      const paidLoanIds = new Set<Id<"finance_loans">>();
      const paidRecurringTotals = new Map<Id<"finance_recurring">, number>();
      if (summary) {
        for (const r of summary.recurringTransactions) {
          paidRecurringIds.add(r.recurringId);
          paidRecurringTotals.set(r.recurringId, r.amount);
        }
        for (const lp of summary.loanPayments) {
          paidLoanIds.add(lp.loanId);
        }
      }

      const effective = computeEffective(
        summarySection,
        entity.recurringDocs,
        activeLoanDocs,
        paidRecurringIds,
        paidLoanIds,
        paidRecurringTotals,
      );

      const fullSummary = makeSummarySection(monthKey, summarySection, summarySection.categories, effective);
      const loansSummary = computeLoansSummary(activeLoanDocs);
      const { todayExpenses, selectedDayExpenses } = computeDayExpenses(allMonthTxs, todayKey(), args.dayKey);

      return buildDashboardResponse(monthKey, args.dayKey, fullSummary, entity, movementByAccount, loansSummary, effective.recurringSummary, todayExpenses, selectedDayExpenses);
    }

    // ── Case 2: Current month, mid-month dayKey ────────────────────────
    // Load all current month transactions, partition pre/post dayKey,
    // compute summary from pre-dayKey transactions, adjust balances.
    const allMonthTxs = await loadFullMonthTransactions(ctx, userId, userGroupIds, scopeArgs, monthKey);

    const preDayKeyTxs = allMonthTxs.filter((tx) => tx.dayKey <= args.dayKey);

    // Summary from pre-dayKey transactions
    const preSummary = buildSummaryFromTransactions(preDayKeyTxs, accountTypeMap, entity.categories);

    // Post-day adjustments
    const { postDayMovements, postDayLoanPayments, postDaySavingContribs } = computePostDayAdjustments(
      allMonthTxs,
      args.dayKey,
      activeAccountIds,
    );

    // Read current ledger and adjust for post-day
    const [currentMovementByAccount] = await Promise.all([
      loadMovementByAccount(ctx, activeAccountIds),
    ]);

    const movementByAccount = new Map<Id<"finance_accounts">, number>();
    for (const accountId of activeAccountIds) {
      const current = currentMovementByAccount.get(accountId) ?? 0;
      const post = postDayMovements.get(accountId) ?? 0;
      movementByAccount.set(accountId, current - post);
    }

    // Adjust loan totals
    for (const loan of activeLoanDocs) {
      const post = postDayLoanPayments.get(loan._id) ?? 0;
      if (post > 0) {
        const current = loan.totalPaid ?? 0;
        (loan as any).totalPaid = Math.max(0, current - post);
      }
    }

    // Adjust saving totals
    for (const saving of entity.savingDocs.filter((s) => !s.isDeleted)) {
      const post = postDaySavingContribs.get(saving._id as unknown as string) ?? 0;
      if (post > 0) {
        const current = saving.totalSaved ?? 0;
        (saving as any).totalSaved = Math.max(0, current - post);
      }
    }

    // Effective from pre-dayKey data
    const effective = computeEffective(
      preSummary,
      entity.recurringDocs,
      activeLoanDocs,
      preSummary._paidRecurringIds,
      preSummary._paidLoanIds,
      preSummary._paidRecurringTotals,
    );

    const summarySection = makeSummarySection(
      monthKey,
      { income: preSummary.income, expense: preSummary.expense, creditExpense: preSummary.creditExpense, netBalance: preSummary.netBalance },
      preSummary.categories,
      effective,
    );

    const loansSummary = computeLoansSummary(activeLoanDocs);
    const { todayExpenses, selectedDayExpenses } = computeDayExpenses(allMonthTxs, todayKey(), args.dayKey);

    return buildDashboardResponse(monthKey, args.dayKey, summarySection, entity, movementByAccount, loansSummary, effective.recurringSummary, todayExpenses, selectedDayExpenses);
  },
});

export const hasAnyTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return false;
    if (args.scope === "shared") {
      const userGroupIds = await getUserGroupIds(ctx, userId);
      const scopeArgs = { scope: args.scope as any, groupId: args.groupId };
      const transactions = await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
      return transactions.length > 0;
    }
    const ownPersonal = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_time", (q) => q.eq("userId", userId))
      .take(25);
    if (ownPersonal.some((tx) => !tx.deletedAt)) return true;
    if (args.scope === "personal") return false;
    const userGroupIds = await getUserGroupIds(ctx, userId);
    for (const groupId of args.groupId ? [args.groupId] : userGroupIds) {
      const groupRows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_group_time", (q) => q.eq("groupId", groupId))
        .take(25);
      if (groupRows.some((tx) => !tx.deletedAt)) return true;
    }
    return false;
  },
});

// ── Empty response helpers ────────────────────────────────────────────────

function emptyDashboardResponse(monthKey: string) {
  return {
    monthKey,
    summary: {
      monthKey,
      income: 0,
      expense: 0,
      creditExpense: 0,
      netBalance: 0,
      categories: [],
      effectiveIncome: 0,
      effectiveExpense: 0,
      effectiveFijos: 0,
      effectiveNetBalance: 0,
    },
    accounts: { currency: "EUR", netWorth: 0, checkingBalance: 0, checkingMinusCreditBalance: 0, savingsBalance: 0, investmentBalance: 0, accounts: [] },
    loans: { currency: "EUR", loans: [] },
    savings: [],
    loansSummary: { totalRemaining: 0, totalMonthlyPayment: 0 },
    recurringSummary: { budget: 0, actual: 0, effectiveCost: 0 },
    todayExpenses: 0,
    selectedDayExpenses: 0,
  };
}

function emptyAsOfDashboardResponse(dayKey: string) {
  const monthKey = dayKey.slice(0, 7);
  const base = emptyDashboardResponse(monthKey);
  return { dayKey, ...base };
}
