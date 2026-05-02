import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getFinanceCategories,
  readCategoryData,
} from "./categories";
import {
  listFinanceTransactionsInMonth,
  listAllFinanceTransactions,
  type FinanceTransactionData,
} from "./transactions";
import {
  readAccountData,
} from "./accounts";
import { listScopedTrackerItems } from "./scope";
import {
  readPlanData,
  type FinancePlanData,
} from "./plans";
import {
  readLoanData,
} from "./loans";
import {
  readSavingData,
} from "./savings";
import {
  getUserGroupIds,
} from "./scope";
import {
  toDayKey,
} from "../shared/dateUtils";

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

const FINANCE_TRACKER_TYPES = {
  transaction: "finance_transaction",
  account: "finance_account",
  plan: "finance_plan",
  loan: "finance_loan",
  saving: "finance_saving",
} as const;

function groupTotalsByCategory(
  categories: Doc<"trackerItems">[],
  baseTotals: Map<Id<"trackerItems">, number>,
): {
  rows: {
    categoryId: Id<"trackerItems">;
    parentId?: Id<"trackerItems">;
    name: string;
    type: string;
    total: number;
    isLeaf: boolean;
  }[];
} {
  const categoryMap = new Map<Id<"trackerItems">, Doc<"trackerItems">>();
  const childrenMap = new Map<Id<"trackerItems">, Id<"trackerItems">[]>();

  for (const category of categories) {
    categoryMap.set(category._id, category);
    const parentId = category.parentId;
    if (parentId) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(category._id);
      childrenMap.set(parentId, list);
    }
  }

  const totals = new Map<Id<"trackerItems">, number>(baseTotals);

  const nodesByDepth = [...categories].sort((a, b) => {
    const depthOf = (item: Doc<"trackerItems">) => {
      let depth = 0;
      let current = item.parentId;
      while (current) {
        depth += 1;
        current = categoryMap.get(current)?.parentId;
      }
      return depth;
    };
    return depthOf(b) - depthOf(a);
  });

  for (const node of nodesByDepth) {
    const parentId = node.parentId;
    if (!parentId) continue;
    const current = totals.get(parentId) ?? 0;
    totals.set(parentId, current + (totals.get(node._id) ?? 0));
  }

  const rows = categories.map((category) => {
    const data = readCategoryData(category);
    const isLeaf = (childrenMap.get(category._id) ?? []).length === 0;
    return {
      categoryId: category._id,
      ...(category.parentId ? { parentId: category.parentId } : {}),
      name: data.name,
      type: data.type,
      total: totals.get(category._id) ?? 0,
      isLeaf,
    };
  });

  rows.sort((a, b) => b.total - a.total);
  return { rows };
}

function applyTransactionToAccountBalance(tx: FinanceTransactionData, accountId: Id<"trackerItems">): number {
  if (tx.kind === "transfer") {
    if (tx.accountId === accountId) return -tx.amount;
    if (tx.toAccountId === accountId) return tx.amount;
    return 0;
  }

  if (tx.accountId !== accountId) return 0;  
  
  if (tx.kind === "income") return tx.amount;
  return -tx.amount;
}

function getPlannedAmountForMonth(plan: FinancePlanData, monthKey: string): number {
  if (!planAppliesToMonth(plan, monthKey)) return 0;

  if (plan.frequency === "yearly" && plan.proration === "monthly") {
    return calculateYearlyProratedMonthlyAmount(plan);
  }

  return plan.amount;
}

function planAppliesToMonth(plan: FinancePlanData, monthKey: string): boolean {
  const { year, month } = parseMonthKey(monthKey);
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEnd = toDayKey(new Date(Date.UTC(year, month, 0)));
  
  if (plan.startDate > monthEnd) return false;
  if (plan.endDate && plan.endDate < monthStart) return false;

  if (plan.frequency === "monthly") return true;
  if (plan.frequency === "yearly") {
    if (plan.proration === "monthly") {
      return true;
    }
    return typeof plan.month === "number" && plan.month === month;
  }

  return true;
}

function calculateYearlyProratedMonthlyAmount(plan: FinancePlanData): number {
  return plan.amount / 12;
}

export const getMonthlySummary = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return {
        monthKey: args.monthKey,
        income: 0,
        expense: 0,
        savings: 0,
        loanPayments: 0,
        netBalance: 0,
        categories: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, transactions] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
    ]);

    let income = 0;
    let expense = 0;
    let savings = 0;
    let loanPayments = 0;

    const baseTotals = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;

      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") expense += tx.amount;
      if (tx.kind === "saving") savings += tx.amount;
      if (tx.kind === "loan_payment") loanPayments += tx.amount;

      const current = baseTotals.get(tx.categoryId) ?? 0;
      baseTotals.set(tx.categoryId, current + tx.amount);
    }

    const netBalance = income - expense - savings - loanPayments;
    const grouped = groupTotalsByCategory(categories, baseTotals).rows;

    return {
      monthKey: args.monthKey,
      income,
      expense,
      savings,
      loanPayments,
      netBalance,
      categories: grouped,
    };
  },
});

export const getCategoryBreakdown = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    parentCategoryId: v.optional(v.id("trackerItems")),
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

    const categoryMap = new Map<Id<"trackerItems">, Doc<"trackerItems">>();
    for (const category of categories) {
      categoryMap.set(category._id, category);
    }

    const directTotals = new Map<Id<"trackerItems">, number>();
    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      directTotals.set(tx.categoryId, (directTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const rollups = groupTotalsByCategory(categories, directTotals).rows;
    const rollupByCategory = new Map<Id<"trackerItems">, number>();
    for (const row of rollups) {
      rollupByCategory.set(row.categoryId, row.total);
    }

    const children = categories.filter((category) => {
      if (args.parentCategoryId) return category.parentId === args.parentCategoryId;
      return !category.parentId;
    });

    return children.map((category) => {
      const data = readCategoryData(category);
      const hasChildren = categories.some((candidate) => candidate.parentId === category._id);
      return {
        categoryId: category._id,
        parentId: category.parentId,
        name: data.name,
        type: data.type,
        total: rollupByCategory.get(category._id) ?? 0,
        hasChildren,
        canDrillDown: hasChildren,
      };
    });
  },
});

export const getAccountBalances = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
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

    const [accounts, transactions] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, scopeArgs),
      listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const activeAccounts = accounts.filter((item) => !item.deletedAt);
    const rows = activeAccounts.map((account) => {
      const accountData = readAccountData(account);
      const movement = transactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      const balance = accountData.initialBalance + movement;
      return {
        accountId: account._id,
        name: accountData.name,
        type: accountData.type,
        currency: accountData.currency,
        initialBalance: accountData.initialBalance,
        movement,
        balance,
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

export const getPlannedVsActual = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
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

    const [plans, transactions, categories] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.plan, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const plannedByCategory = new Map<Id<"trackerItems">, number>();
    for (const planDoc of plans) {
      if (planDoc.deletedAt) continue;
      const plan = readPlanData(planDoc);
      const plannedAmount = getPlannedAmountForMonth(plan, args.monthKey);
      if (plannedAmount <= 0) continue;
      plannedByCategory.set(plan.categoryId, (plannedByCategory.get(plan.categoryId) ?? 0) + plannedAmount);
    }

    const actualByCategory = new Map<Id<"trackerItems">, number>();
    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      actualByCategory.set(tx.categoryId, (actualByCategory.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const categoryMap = new Map<Id<"trackerItems">, string>();
    for (const category of categories) {
      const data = readCategoryData(category);
      categoryMap.set(category._id, data.name);
    }

    const categoryIds = new Set<Id<"trackerItems">>([
      ...plannedByCategory.keys(),
      ...actualByCategory.keys(),
    ]);

    const rows = Array.from(categoryIds).map((categoryId) => {
      const planned = plannedByCategory.get(categoryId) ?? 0;
      const actual = actualByCategory.get(categoryId) ?? 0;
      return {
        monthKey: args.monthKey,
        categoryId,
        categoryName: categoryMap.get(categoryId) ?? "Categoria",
        planned,
        actual,
        delta: actual - planned,
      };
    });

    rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      monthKey: args.monthKey,
      rows,
    };
  },
});

export const getFinanceDashboard = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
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
          savings: 0,
          loanPayments: 0,
          netBalance: 0,
          categories: [],
        },
        accounts: {
          currency: "EUR",
          netWorth: 0,
          accounts: [],
        },
        loans: {
          currency: "EUR",
          loans: [],
        },
        savings: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [categories, monthTransactions, allTransactions, accountDocs, loanDocs, savingDocs] =
      await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
        listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.loan, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.saving, scopeArgs),
      ]);

    let income = 0;
    let expense = 0;
    let savingsTotal = 0;
    let loanPayments = 0;
    const baseTotals = new Map<Id<"trackerItems">, number>();

    for (const tx of monthTransactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") expense += tx.amount;
      if (tx.kind === "saving") savingsTotal += tx.amount;
      if (tx.kind === "loan_payment") loanPayments += tx.amount;
      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const summary = {
      monthKey: args.monthKey,
      income,
      expense,
      savings: savingsTotal,
      loanPayments,
      netBalance: income - expense - savingsTotal - loanPayments,
      categories: groupTotalsByCategory(categories, baseTotals).rows,
    };

    const activeAccounts = accountDocs.filter((item) => !item.deletedAt);
    const accountRows = activeAccounts.map((account) => {
      const accountData = readAccountData(account);
      const movement = allTransactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      return {
        accountId: account._id,
        name: accountData.name,
        type: accountData.type,
        currency: accountData.currency,
        initialBalance: accountData.initialBalance,
        movement,
        balance: accountData.initialBalance + movement,
      };
    });

    const accounts = {
      currency: "EUR",
      netWorth: accountRows.reduce((sum, row) => sum + row.balance, 0),
      accounts: accountRows,
    };

    const paidByLoan = new Map<Id<"trackerItems">, number>();
    for (const tx of allTransactions) {
      if (tx.kind !== "loan_payment" || !tx.loanId) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const loans = {
      currency: "EUR",
      loans: loanDocs
        .filter((loan) => !loan.deletedAt)
        .map((loan) => {
          const data = readLoanData(loan);
          const totalPaid = paidByLoan.get(loan._id) ?? 0;
          const remainingPrincipal = Math.max(data.principal - totalPaid, 0);
          return {
            loanId: loan._id,
            name: data.name,
            principal: data.principal,
            interestRate: data.interestRate,
            termMonths: data.termMonths,
            startDate: data.startDate,
            type: data.type,
            totalPaid,
            remainingPrincipal,
            progress: data.principal <= 0 ? 0 : Math.min(totalPaid / data.principal, 1),
          };
        }),
    };

    const savingsByGoal = new Map<Id<"trackerItems">, number>();
    for (const tx of allTransactions) {
      if (tx.kind !== "saving" || !tx.savingId) continue;
      savingsByGoal.set(tx.savingId, (savingsByGoal.get(tx.savingId) ?? 0) + tx.amount);
    }

    const savings = savingDocs
      .filter((saving) => !saving.deletedAt)
      .map((saving) => {
        const data = readSavingData(saving);
        const totalSaved = savingsByGoal.get(saving._id) ?? 0;
        return {
          savingId: saving._id,
          name: data.name,
          targetAmount: data.targetAmount,
          targetDate: data.targetDate,
          totalSaved,
          remaining: Math.max(data.targetAmount - totalSaved, 0),
          progress: data.targetAmount > 0 ? Math.min(totalSaved / data.targetAmount, 1) : 0,
        };
      });

    return {
      monthKey: args.monthKey,
      summary,
      accounts,
      loans,
      savings,
    };
  },
});
