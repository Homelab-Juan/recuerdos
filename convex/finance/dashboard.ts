import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getFinanceAccounts } from "./accounts";
import { getFinanceCategories } from "./categories";
import { getFinanceLoans } from "./loans";
import { getFinanceRecurring, getMonthlyAmount } from "./recurring";
import { getFinanceSavings } from "./savings";
import { getUserGroupIds } from "./scope";
import { isDraftSplit } from "./transactionHelpers";
import {
  listAllFinanceTransactions,
  listFinanceTransactionsInMonth,
  listFinanceTransactionsInMonthUpTo,
  type FinanceTransactionKind
} from "./transactions";

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error("monthKey invalido");
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) {
    throw new Error("monthKey invalido");
  }

  return { year, month };
}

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

function getDayRange(dayKey: string): { startMs: number; endMsExclusive: number } {
  const [year, month, day] = dayKey.split("-").map(Number);
  return {
    startMs: Date.UTC(year, month - 1, day, 0, 0, 0, 0),
    endMsExclusive: Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0),
  };
}

export function applyTransactionToAccountBalance(
  tx: { kind: FinanceTransactionKind; accountId: Id<"finance_accounts">; toAccountId?: Id<"finance_accounts">; amount: number },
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

/**
 * Single pass over the transaction list producing each account's net movement.
 * Avoids O(accounts × transactions) re-scans when computing balances.
 */
export function buildMovementByAccount(
  txs: ReadonlyArray<{ kind: FinanceTransactionKind; accountId: Id<"finance_accounts">; toAccountId?: Id<"finance_accounts">; amount: number }>,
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

/**
 * Per-account net movement read from the maintained `finance_account_balances`
 * ledger (kept in sync by the finance_transactions trigger) instead of scanning
 * the transaction history. Mirrors `getAccountBalances`.
 *
 * Reads ALL ledger rows in a single query (the table is at most one row per
 * account, so the row count is bounded by the number of accounts in the
 * deployment) and filters to the requested `accountIds` in JS. This replaces
 * the previous 1-query-per-account fan-out which was O(accounts) round-trips.
 */
async function loadMovementByAccount(
  ctx: QueryCtx,
  accountIds: ReadonlyArray<Id<"finance_accounts">>,
): Promise<Map<Id<"finance_accounts">, number>> {
  const movement = new Map<Id<"finance_accounts">, number>();
  if (accountIds.length === 0) return movement;
  const requested = new Set(accountIds);
  // The ledger is unique per account (trigger maintains that invariant), so
  // a full table collect is bounded by the number of accounts in the
  // deployment — typically a few hundred at most.
  const allRows = await ctx.db.query("finance_account_balances").collect();
  for (const row of allRows) {
    if (!requested.has(row.accountId)) continue;
    movement.set(row.accountId, row.movement);
  }
  return movement;
}

/**
 * Total principal paid per loan, read via the `by_loanId` index so we touch only
 * that loan's own transactions instead of the whole history. Equivalent to
 * summing the expanded expense lines that carry `loanId`: a split parent
 * inherits its `loanId` and its children sum back to the parent amount, so
 * counting the parent amount once is exact.
 */
async function loadPaidByLoan(
  ctx: QueryCtx,
  loanIds: ReadonlyArray<Id<"finance_loans">>,
): Promise<Map<Id<"finance_loans">, number>> {
  const paid = new Map<Id<"finance_loans">, number>();
  await Promise.all(
    loanIds.map(async (loanId) => {
      let total = 0;
      const rows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_loanId", (q) => q.eq("loanId", loanId))
        .take(MAX_TXS_PER_LOAN);
      for (const tx of rows) {
        if (tx.deletedAt) continue;
        if (tx.kind !== "expense") continue;
        if (isDraftSplit(tx)) continue;
        total += tx.amount;
      }
      paid.set(loanId, total);
    }),
  );
  return paid;
}

/**
 * Total saved per legacy saving, read via the `by_savingId` index. The
 * dashboard's savings widget shows `finance_savings` rows; split items only
 * reference `finance_goals`, so a saving's total comes solely from whole
 * (non-split) expense transactions that link to it.
 */
async function loadSavedBySaving(
  ctx: QueryCtx,
  savingIds: ReadonlyArray<Id<"finance_savings">>,
): Promise<Map<Id<"finance_savings">, number>> {
  const saved = new Map<Id<"finance_savings">, number>();
  await Promise.all(
    savingIds.map(async (savingId) => {
      let total = 0;
      const rows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_savingId", (q) => q.eq("savingId", savingId))
        .take(MAX_TXS_PER_SAVING);
      for (const tx of rows) {
        if (tx.deletedAt) continue;
        if (tx.kind !== "expense") continue;
        if (tx.isSplit === true) continue;
        if (isDraftSplit(tx)) continue;
        total += tx.amount;
      }
      saved.set(savingId, total);
    }),
  );
  return saved;
}

/**
 * Add 1 day to a `YYYY-MM-DD` dayKey. Used by the as-of dashboard to
 * derive the start of the "post-day" window (the day AFTER the
 * selected dayKey) for ledger-adjustment queries. Validates the input
 * format and clamps to month-end on overflow. Returns the same format.
 */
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

/**
 * Per-account net movement for transactions dated strictly AFTER
 * `postDayKey` (i.e. occurring on `postDayKey` and later). Uses the
 * `by_account_day` index to bound the read by the post-day window —
 * normally a small set of recent transactions. Mirrors the sign
 * convention of `applyTransactionToAccountBalance` and ignores
 * soft-deleted rows (matching the maintained ledger's semantics).
 */
async function loadPostDayDeltaByAccount(
  ctx: QueryCtx,
  accountIds: ReadonlyArray<Id<"finance_accounts">>,
  postDayKey: string,
): Promise<Map<Id<"finance_accounts">, number>> {
  const delta = new Map<Id<"finance_accounts">, number>();
  await Promise.all(
    accountIds.map(async (accountId) => {
      let sum = 0;
      // Read by account + day range. `.take(MAX_PER_ACCOUNT)` is a
      // safety bound for a runaway user; typical post-day windows
      // are 1-30 days of activity per account.
      const rows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_account_day", (q) =>
          q.eq("accountId", accountId).gte("dayKey", postDayKey),
        )
        .take(MAX_POST_DAY_PER_ACCOUNT);
      for (const tx of rows) {
        if (tx.deletedAt) continue;
        sum += applyTransactionToAccountBalance(tx, accountId);
      }
      delta.set(accountId, sum);
    }),
  );
  return delta;
}

/**
 * Per-loan expense amount dated strictly AFTER `postDayKey`. Used by
 * the as-of dashboard to subtract post-day loan payments from the
 * current `loadPaidByLoan` total. Mirrors the
 * `kind === "expense" && !isDraftSplit` filter from `loadPaidByLoan`.
 * Reads via `by_loanId` (no time-bounded compound index exists on
 * `finance_transactions`) and filters in JS — the per-loan set is
 * typically small (a few hundred payments at most).
 */
async function loadPostDayLoanPayments(
  ctx: QueryCtx,
  loanIds: ReadonlyArray<Id<"finance_loans">>,
  postDayKey: string,
): Promise<Map<Id<"finance_loans">, number>> {
  const paid = new Map<Id<"finance_loans">, number>();
  await Promise.all(
    loanIds.map(async (loanId) => {
      let total = 0;
      const rows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_loanId", (q) => q.eq("loanId", loanId))
        .take(MAX_POST_DAY_PER_LOAN);
      for (const tx of rows) {
        if (tx.deletedAt) continue;
        if (tx.kind !== "expense") continue;
        if (isDraftSplit(tx)) continue;
        if (tx.dayKey < postDayKey) continue;
        total += tx.amount;
      }
      paid.set(loanId, total);
    }),
  );
  return paid;
}

/**
 * Per-saving expense amount dated strictly AFTER `postDayKey`. Used by
 * the as-of dashboard to subtract post-day saving contributions from
 * the current `loadSavedBySaving` total. Mirrors the same filter as
 * `loadSavedBySaving`.
 */
async function loadPostDaySavingContributions(
  ctx: QueryCtx,
  savingIds: ReadonlyArray<Id<"finance_savings">>,
  postDayKey: string,
): Promise<Map<Id<"finance_savings">, number>> {
  const saved = new Map<Id<"finance_savings">, number>();
  await Promise.all(
    savingIds.map(async (savingId) => {
      let total = 0;
      const rows = await ctx.db
        .query("finance_transactions")
        .withIndex("by_savingId", (q) => q.eq("savingId", savingId))
        .take(MAX_POST_DAY_PER_SAVING);
      for (const tx of rows) {
        if (tx.deletedAt) continue;
        if (tx.kind !== "expense") continue;
        if (tx.isSplit === true) continue;
        if (isDraftSplit(tx)) continue;
        if (tx.dayKey < postDayKey) continue;
        total += tx.amount;
      }
      saved.set(savingId, total);
    }),
  );
  return saved;
}

const MAX_POST_DAY_PER_ACCOUNT = 500;
const MAX_POST_DAY_PER_LOAN = 500;
const MAX_POST_DAY_PER_SAVING = 500;
const MAX_TXS_PER_LOAN = 2000;
const MAX_TXS_PER_SAVING = 2000;

export const getMonthlySummary = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return {
        monthKey: args.monthKey,
        income: 0,
        expense: 0,
        netBalance: 0,
        categories: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, transactions, accounts] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
      getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs),
    ]);

    let income = 0;
    let expense = 0;
    let creditExpense = 0;

    const baseTotals = new Map<Id<"finance_categories">, number>();
    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const account of accounts) {
      accountTypeMap.set(account._id, account.type);
    }

    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "initial_balance") continue;

      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") {
        const accountType = accountTypeMap.get(tx.accountId);
        if (accountType === "credit") {
          creditExpense += tx.amount;
        } else {
          expense += tx.amount;
        }
      }
      if (!tx.categoryId) continue;

      const current = baseTotals.get(tx.categoryId) ?? 0;
      baseTotals.set(tx.categoryId, current + tx.amount);
    }

    const netBalance = income - expense;
    const grouped = groupTotalsByCategory(categories, baseTotals).rows;

    return {
      monthKey: args.monthKey,
      income,
      expense,
      creditExpense,
      netBalance,
      categories: grouped,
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
      return {
        monthKey: args.monthKey,
        rows: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, transactions] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
    ]);

    const categoryMap = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
    for (const category of categories) {
      categoryMap.set(category._id, category);
    }

    const directTotals = new Map<Id<"finance_categories">, number>();
    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "initial_balance") continue;
      if (!tx.categoryId) continue;
      directTotals.set(tx.categoryId, (directTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const rollups = groupTotalsByCategory(categories, directTotals).rows;
    const rollupByCategory = new Map<Id<"finance_categories">, number>();
    for (const row of rollups) {
      rollupByCategory.set(row.categoryId, row.total);
    }

    const children = args.parentCategoryId
      ? categories.filter((category) => category.parentIds?.includes(args.parentCategoryId!))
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
      return {
        currency: "EUR",
        netWorth: 0,
        accounts: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const accounts = await getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs);
    const activeAccounts = accounts.filter((item) => !item.isDeleted);
    // Read maintained per-account movement instead of scanning the ledger.
    const movementByAccount = new Map<Id<"finance_accounts">, number>();
    await Promise.all(
      activeAccounts.map(async (account) => {
        const row = await ctx.db
          .query("finance_account_balances")
          .withIndex("by_account", (q) => q.eq("accountId", account._id))
          .unique();
        movementByAccount.set(account._id, row?.movement ?? 0);
      }),
    );
    const rows = activeAccounts.map((account) => {
      const movement = movementByAccount.get(account._id) ?? 0;
      const balance = account.initialBalance + movement;
      return {
        accountId: account._id,
        userId: account.userId,
        name: account.name,
        type: account.type,
        currency: account.currency,
        initialBalance: account.initialBalance,
        movement,
        balance,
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

    return {
      currency: "EUR",
      netWorth,
      accounts: rows,
    };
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
      return {
        monthKey: args.monthKey,
        summary: {
          monthKey: args.monthKey,
          income: 0,
          expense: 0,
          creditExpense: 0,
          netBalance: 0,
          categories: [],
        },
        accounts: {
          currency: "EUR",
          netWorth: 0,
          checkingBalance: 0,
          checkingMinusCreditBalance: 0,
          savingsBalance: 0,
          investmentBalance: 0,
          accounts: [],
        },
        loans: {
          currency: "EUR",
          loans: [],
        },
        savings: [],
        loansSummary: {
          totalRemaining: 0,
          totalMonthlyPayment: 0,
        },
        recurringSummary: {
          budget: 0,
          actual: 0,
          effectiveCost: 0,
        },
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, monthTransactions, accountDocs, loanDocs, savingDocs, recurringDocs] =
      await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
        getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs),
        getFinanceLoans(ctx, userId, userGroupIds, scopeArgs),
        getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
        getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs),
      ]);

    let income = 0;
    let expense = 0;
    let creditExpense = 0;
    const baseTotals = new Map<Id<"finance_categories">, number>();
    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const account of accountDocs) {
      accountTypeMap.set(account._id, account.type);
    }

    for (const tx of monthTransactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "initial_balance") continue;
      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") {
        const accountType = accountTypeMap.get(tx.accountId);
        if (accountType === "credit") {
          creditExpense += tx.amount;
        } else {
          expense += tx.amount;
        }
      }
      if (!tx.categoryId) continue;
      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const summary = {
      monthKey: args.monthKey,
      income,
      expense,
      creditExpense,
      netBalance: income - expense,
      categories: groupTotalsByCategory(categories, baseTotals).rows,
    };

    const activeAccounts = accountDocs.filter((item) => !item.isDeleted);
    const activeLoanDocs = loanDocs.filter((loan) => !loan.isDeleted);
    const activeSavingDocs = savingDocs.filter((saving) => !saving.isDeleted);
    const [movementByAccount, paidByLoan, savedBySaving] = await Promise.all([
      loadMovementByAccount(ctx, activeAccounts.map((a) => a._id)),
      loadPaidByLoan(ctx, activeLoanDocs.map((l) => l._id)),
      loadSavedBySaving(ctx, activeSavingDocs.map((s) => s._id)),
    ]);
    const accountRows = activeAccounts.map((account) => {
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

    const netWorth = accountRows.reduce((sum, row) => sum + row.balance, 0);
    const checkingBalance = accountRows
      .filter((row) => row.type === "checking")
      .reduce((sum, row) => sum + row.balance, 0);
    const savingsBalance = accountRows
      .filter((row) => row.type === "savings")
      .reduce((sum, row) => sum + row.balance, 0);
    const investmentBalance = accountRows
      .filter((row) => row.type === "investment")
      .reduce((sum, row) => sum + row.balance, 0);
    const creditBalance = accountRows
      .filter((row) => row.type === "credit")
      .reduce((sum, row) => sum + row.balance, 0);

    const accounts = {
      currency: "EUR",
      netWorth,
      checkingBalance,
      checkingMinusCreditBalance: checkingBalance + creditBalance,
      savingsBalance,
      investmentBalance,
      accounts: accountRows,
    };

    const loans = {
      currency: "EUR",
      loans: activeLoanDocs.map((loan) => {
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        // v2 schema no longer stores the "original" principal; it
        // is reconstructible as the sum of paid + remaining.
        const originalPrincipal = loan.remainingPrincipal + totalPaid;
        const remainingPrincipal = loan.remainingPrincipal;
        return {
          loanId: loan._id,
          name: loan.name,
          principal: originalPrincipal,
          interestRate: loan.initialRate,
          termMonths: loan.termMonths,
          startDate: loan.startDate,
          type: loan.rateType,
          totalPaid,
          remainingPrincipal,
          progress: originalPrincipal <= 0 ? 0 : Math.min(totalPaid / originalPrincipal, 1),
        };
      }),
    };

    const savings = activeSavingDocs.map((saving) => {
      const totalSaved = savedBySaving.get(saving._id) ?? 0;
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

    const activeLoans = loanDocs.filter((loan) => !loan.isDeleted);
    const loansTotalRemaining = activeLoans.reduce(
      (sum, loan) => sum + Math.max(loan.remainingPrincipal, 0),
      0,
    );
    const loansTotalMonthlyPayment = activeLoans.reduce(
      (sum, loan) => sum + loan.currentInstallment,
      0,
    );

    const nonLoanRecurring = recurringDocs.filter((r) => !r.loanId && !r.isDeleted && r.isActive && r.kind !== "income");
    const recurringBudget = nonLoanRecurring.reduce((sum, r) => sum + getMonthlyAmount(r), 0);
    const nonLoanRecurringIds = new Set(nonLoanRecurring.map((r) => r._id));

    let recurringActual = 0;
    const allRecurringTxById = new Map<Id<"finance_recurring">, number>();
    for (const tx of monthTransactions) {
      if (!tx.recurringId) continue;
      allRecurringTxById.set(tx.recurringId, (allRecurringTxById.get(tx.recurringId) ?? 0) + tx.amount);
      if (nonLoanRecurringIds.has(tx.recurringId)) {
        recurringActual += tx.amount;
      }
    }

    let recurringEffectiveCost = 0;
    for (const r of nonLoanRecurring) {
      const actual = allRecurringTxById.get(r._id);
      recurringEffectiveCost += actual !== undefined ? actual : getMonthlyAmount(r);
    }

    let effectiveIncome = income;
    let effectiveExpense = expense;
    for (const r of recurringDocs) {
      if (r.isDeleted || !r.isActive) continue;
      if (r.loanId) continue;
      if (allRecurringTxById.has(r._id)) continue;
      const monthly = getMonthlyAmount(r);
      if (r.kind === 'income') effectiveIncome += monthly;
      if (r.kind === 'expense') effectiveExpense += monthly;
    }
    const monthLoanPaid = new Set<Id<"finance_loans">>();
    for (const tx of monthTransactions) {
      if (tx.kind === "expense" && tx.loanId) {
        monthLoanPaid.add(tx.loanId);
      }
    }
    for (const loan of activeLoans) {
      if (!monthLoanPaid.has(loan._id)) effectiveExpense += loan.currentInstallment;
    }

    const summaryWithEffective = {
      ...summary,
      effectiveIncome,
      effectiveExpense,
      effectiveFijos: recurringEffectiveCost + loansTotalMonthlyPayment,
      effectiveNetBalance: effectiveIncome - effectiveExpense,
    };

    return {
      monthKey: args.monthKey,
      summary: summaryWithEffective,
      accounts,
      loans,
      savings,
      loansSummary: {
        totalRemaining: loansTotalRemaining,
        totalMonthlyPayment: loansTotalMonthlyPayment,
      },
      recurringSummary: {
        budget: recurringBudget,
        actual: recurringActual,
        effectiveCost: recurringEffectiveCost,
      },
    };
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
      const monthKey = args.dayKey.slice(0, 7);
      return {
        dayKey: args.dayKey,
        monthKey,
        summary: {
          monthKey,
          income: 0,
          expense: 0,
          creditExpense: 0,
          netBalance: 0,
          categories: [],
        },
        accounts: {
          currency: "EUR",
          netWorth: 0,
          checkingBalance: 0,
          checkingMinusCreditBalance: 0,
          savingsBalance: 0,
          investmentBalance: 0,
          accounts: [],
        },
        loans: {
          currency: "EUR",
          loans: [],
        },
        savings: [],
        loansSummary: {
          totalRemaining: 0,
          totalMonthlyPayment: 0,
        },
        recurringSummary: {
          budget: 0,
          actual: 0,
          effectiveCost: 0,
        },
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const monthKey = args.dayKey.slice(0, 7);
    const { endMsExclusive } = getDayRange(args.dayKey);

    // For the as-of view, account balances and loan/savings totals
    // need to reflect the state at the end of `dayKey`, not today.
    // The cheapest way to do this: start from the maintained
    // `finance_account_balances` ledger (current state) and subtract
    // the post-day delta for each affected entity. This replaces the
    // old 5-year `listAllFinanceTransactionsUpTo` scan that read every
    // transaction ever.
    const postDayKey = incrementDayKey(args.dayKey);

    const [categories, monthTransactions, accountDocs, loanDocs, savingDocs, recurringDocs] =
      await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonthUpTo(ctx, userId, userGroupIds, scopeArgs, monthKey, endMsExclusive),
        getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs),
        getFinanceLoans(ctx, userId, userGroupIds, scopeArgs),
        getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
        getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs),
      ]);

    let income = 0;
    let expense = 0;
    let creditExpense = 0;
    const baseTotals = new Map<Id<"finance_categories">, number>();
    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const account of accountDocs) {
      accountTypeMap.set(account._id, account.type);
    }

    for (const tx of monthTransactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "initial_balance") continue;
      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") {
        const accountType = accountTypeMap.get(tx.accountId);
        if (accountType === "credit") {
          creditExpense += tx.amount;
        } else {
          expense += tx.amount;
        }
      }
      if (!tx.categoryId) continue;
      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const summary = {
      monthKey,
      income,
      expense,
      creditExpense,
      netBalance: income - expense,
      categories: groupTotalsByCategory(categories, baseTotals).rows,
    };

    const activeAccounts = accountDocs.filter((item) => !item.isDeleted);
    const activeAccountIds = activeAccounts.map((a) => a._id);
    const activeLoanDocs = loanDocs.filter((loan) => !loan.isDeleted);
    const activeSavingDocs = savingDocs.filter((saving) => !saving.isDeleted);

    // Compute the post-day delta for each account from the
    // `by_account_day` index (bounded by the post-day window) and
    // subtract it from the current ledger movement.
    const [currentMovementByAccount, postDayDeltaByAccount, paidByLoanCurrent, savedBySavingCurrent, postDayLoanPayments, postDaySavingContribs] =
      await Promise.all([
        loadMovementByAccount(ctx, activeAccountIds),
        loadPostDayDeltaByAccount(ctx, activeAccountIds, postDayKey),
        loadPaidByLoan(ctx, activeLoanDocs.map((l) => l._id)),
        loadSavedBySaving(ctx, activeSavingDocs.map((s) => s._id)),
        loadPostDayLoanPayments(ctx, activeLoanDocs.map((l) => l._id), postDayKey),
        loadPostDaySavingContributions(ctx, activeSavingDocs.map((s) => s._id), postDayKey),
      ]);

    const movementByAccount = new Map<Id<"finance_accounts">, number>();
    for (const accountId of activeAccountIds) {
      const current = currentMovementByAccount.get(accountId) ?? 0;
      const postDelta = postDayDeltaByAccount.get(accountId) ?? 0;
      movementByAccount.set(accountId, current - postDelta);
    }
    const paidByLoan = new Map<Id<"finance_loans">, number>();
    for (const loanId of activeLoanDocs.map((l) => l._id)) {
      const total = paidByLoanCurrent.get(loanId) ?? 0;
      const post = postDayLoanPayments.get(loanId) ?? 0;
      paidByLoan.set(loanId, total - post);
    }
    const savingsByGoal = new Map<string, number>();
    for (const savingId of activeSavingDocs.map((s) => s._id)) {
      const key = savingId as unknown as string;
      const total = savedBySavingCurrent.get(savingId) ?? 0;
      const post = postDaySavingContribs.get(savingId) ?? 0;
      savingsByGoal.set(key, total - post);
    }

    const accountRows = activeAccounts.map((account) => {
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

    const netWorth = accountRows.reduce((sum, row) => sum + row.balance, 0);
    const checkingBalance = accountRows
      .filter((row) => row.type === "checking")
      .reduce((sum, row) => sum + row.balance, 0);
    const savingsBalance = accountRows
      .filter((row) => row.type === "savings")
      .reduce((sum, row) => sum + row.balance, 0);
    const investmentBalance = accountRows
      .filter((row) => row.type === "investment")
      .reduce((sum, row) => sum + row.balance, 0);
    const creditBalance = accountRows
      .filter((row) => row.type === "credit")
      .reduce((sum, row) => sum + row.balance, 0);

    const accounts = {
      currency: "EUR",
      netWorth,
      checkingBalance,
      checkingMinusCreditBalance: checkingBalance + creditBalance,
      savingsBalance,
      investmentBalance,
      accounts: accountRows,
    };

    const loans = {
      currency: "EUR",
      loans: activeLoanDocs.map((loan) => {
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        // v2 schema no longer stores the "original" principal; it
        // is reconstructible as the sum of paid + remaining.
        const originalPrincipal = loan.remainingPrincipal + totalPaid;
        const remainingPrincipal = loan.remainingPrincipal;
        return {
          loanId: loan._id,
          name: loan.name,
          principal: originalPrincipal,
          interestRate: loan.initialRate,
          termMonths: loan.termMonths,
          startDate: loan.startDate,
          type: loan.rateType,
          totalPaid,
          remainingPrincipal,
          progress: originalPrincipal <= 0 ? 0 : Math.min(totalPaid / originalPrincipal, 1),
        };
      }),
    };

    const savings = activeSavingDocs.map((saving) => {
      const totalSaved = savingsByGoal.get(saving._id as unknown as string) ?? 0;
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

    const activeLoans = loanDocs.filter((loan) => !loan.isDeleted);
    const loansTotalRemaining = activeLoans.reduce(
      (sum, loan) => sum + Math.max(loan.remainingPrincipal, 0),
      0,
    );
    const loansTotalMonthlyPayment = activeLoans.reduce(
      (sum, loan) => sum + loan.currentInstallment,
      0,
    );

    const nonLoanRecurring = recurringDocs.filter((r) => !r.loanId && !r.isDeleted && r.isActive && r.kind !== "income");
    const recurringBudget = nonLoanRecurring.reduce((sum, r) => sum + getMonthlyAmount(r), 0);
    const nonLoanRecurringIds = new Set(nonLoanRecurring.map((r) => r._id));

    let recurringActual = 0;
    const allRecurringTxById = new Map<Id<"finance_recurring">, number>();
    for (const tx of monthTransactions) {
      if (!tx.recurringId) continue;
      allRecurringTxById.set(tx.recurringId, (allRecurringTxById.get(tx.recurringId) ?? 0) + tx.amount);
      if (nonLoanRecurringIds.has(tx.recurringId)) {
        recurringActual += tx.amount;
      }
    }

    let recurringEffectiveCost = 0;
    for (const r of nonLoanRecurring) {
      const actual = allRecurringTxById.get(r._id);
      recurringEffectiveCost += actual !== undefined ? actual : getMonthlyAmount(r);
    }

    let effectiveIncome = income;
    let effectiveExpense = expense;
    for (const r of recurringDocs) {
      if (r.isDeleted || !r.isActive) continue;
      if (r.loanId) continue;
      if (allRecurringTxById.has(r._id)) continue;
      const monthly = getMonthlyAmount(r);
      if (r.kind === 'income') effectiveIncome += monthly;
      if (r.kind === 'expense') effectiveExpense += monthly;
    }
    const monthLoanPaid = new Set<Id<"finance_loans">>();
    for (const tx of monthTransactions) {
      if (tx.kind === "expense" && tx.loanId) {
        monthLoanPaid.add(tx.loanId);
      }
    }
    for (const loan of activeLoans) {
      if (!monthLoanPaid.has(loan._id)) effectiveExpense += loan.currentInstallment;
    }

    const summaryWithEffective = {
      ...summary,
      effectiveIncome,
      effectiveExpense,
      effectiveFijos: recurringEffectiveCost + loansTotalMonthlyPayment,
      effectiveNetBalance: effectiveIncome - effectiveExpense,
    };

    return {
      dayKey: args.dayKey,
      monthKey,
      summary: summaryWithEffective,
      accounts,
      loans,
      savings,
      loansSummary: {
        totalRemaining: loansTotalRemaining,
        totalMonthlyPayment: loansTotalMonthlyPayment,
      },
      recurringSummary: {
        budget: recurringBudget,
        actual: recurringActual,
        effectiveCost: recurringEffectiveCost,
      },
    };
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
