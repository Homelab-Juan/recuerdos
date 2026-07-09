/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const financeGrantsApi = api as any;

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyPublicApi = api as any;

describe("listFinanceTransactionsInMonthUpTo — shared transaction time cutoff", () => {
  it("excludes shared transactions that occur after the cutoff day", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Owner inserts two transactions in the same month:
    //   - June 5 (before the cutoff)
    //   - June 25 (after the cutoff day of June 15)
    const txBefore = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 10,
        kind: "expense",
        dayKey: "2026-06-05",
        occurredAt: Date.parse("2026-06-05T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 20,
        kind: "expense",
        dayKey: "2026-06-25",
        occurredAt: Date.parse("2026-06-25T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Share the account to grantee.
    await t
      .withIdentity({ subject: owner })
      .mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
});

    // As grantee, query month transactions up to June 15.
    const cutoffMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "all" },
        "2026-06",
        cutoffMs,
      );
    });

    // Only the June 5 transaction should be included; June 25 is excluded.
    expect(rows).toHaveLength(1);
    expect(rows[0].parentId).toBe(txBefore);
    expect(rows[0].amount).toBe(10);
  });

  it("includes shared transactions before or on the cutoff day", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const txOnDay = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 15,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.parse("2026-06-15T10:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t
      .withIdentity({ subject: owner })
      .mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
});

    const cutoffMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "all" },
        "2026-06",
        cutoffMs,
      );
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].parentId).toBe(txOnDay);
  });

  it("applies the cutoff in shared scope mode too", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 30,
        kind: "expense",
        dayKey: "2026-06-20",
        occurredAt: Date.parse("2026-06-20T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t
      .withIdentity({ subject: owner })
      .mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
});

    const cutoffMs = Date.parse("2026-06-10T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "shared" },
        "2026-06",
        cutoffMs,
      );
    });

    expect(rows).toHaveLength(0);
  });
});

describe("listAllFinanceTransactionsUpTo — shared transaction time window", () => {
  it("excludes shared transactions outside the 5-year window", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Transaction from 2020 (more than 5 years before 2026-06-15).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 99,
        kind: "expense",
        dayKey: "2020-01-05",
        occurredAt: Date.parse("2020-01-05T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const recentTx = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 50,
        kind: "expense",
        dayKey: "2026-06-10",
        occurredAt: Date.parse("2026-06-10T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t
      .withIdentity({ subject: owner })
      .mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
});

    const endMsExclusive = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listAllFinanceTransactionsUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listAllFinanceTransactionsUpTo(
        ctx,
        grantee,
        { scope: "all" },
        endMsExclusive,
      );
    });

    // Only the recent transaction should be included; the 2020 one excluded.
    const recentLines = rows.filter((r) => r.parentId === recentTx);
    expect(recentLines).toHaveLength(1);
    const oldLines = rows.filter((r) => r.amount === 99);
    expect(oldLines).toHaveLength(0);
  });

  it("applies the 5-year window in shared scope mode", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 999,
        kind: "expense",
        dayKey: "2030-01-01",
        occurredAt: Date.parse("2030-01-01T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t
      .withIdentity({ subject: owner })
      .mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
});

    const endMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listAllFinanceTransactionsUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listAllFinanceTransactionsUpTo(
        ctx,
        grantee,
        { scope: "shared" },
        endMs,
      );
    });

    const futureLines = rows.filter((r) => r.amount === 999);
    expect(futureLines).toHaveLength(0);
  });
});

describe("getFinanceDashboard — loan effective installment projection", () => {
  async function setupLoanData(
    t: ReturnType<typeof convexTest>,
  ): Promise<{
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    loanId: Id<"finance_loans">;
  }> {
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 1000,
        currentBalance: 1000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Loan Payment",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        accountId,
        name: "Car Loan",
        startDate: "2026-01-01",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 400,
        firstInstallment: 400,
        firstInstallmentDayKey: "2026-02-15",
        remainingPrincipal: 20000,
        originalPrincipal: 20000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    return { userId, accountId, categoryId, loanId };
  }

  it("projects loan installment when no payment exists in the current month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, loanId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    // Create a historical payment (last month) but NOT in the current month.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: (
          await ctx.db
            .query("finance_accounts")
            .withIndex("by_userId_isDeleted", (q) =>
              q.eq("userId", userId).eq("isDeleted", false),
            )
            .first()!
        )!._id,
        amount: 400,
        kind: "expense",
        loanId,
        dayKey: "2026-05-15",
        occurredAt: Date.parse("2026-05-15T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboard,
      { monthKey: "2026-06", scope: "personal" },
    );

    // No June payment exists, so the installment should be projected.
    expect(dashboard.summary.effectiveExpense).toBe(
      dashboard.summary.expense + 400,
    );
    expect(dashboard.summary.effectiveNetBalance).toBe(
      dashboard.summary.effectiveIncome - dashboard.summary.effectiveExpense,
    );
  });

  it("does NOT double-count loan installment when payment exists this month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId, loanId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    // Create a payment in the current month.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 400,
        kind: "expense",
        categoryId,
        loanId,
        dayKey: "2026-06-15",
        occurredAt: Date.parse("2026-06-15T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboard,
      { monthKey: "2026-06", scope: "personal" },
    );

    // The 400 is already in `expense` → effectiveExpense should equal expense.
    expect(dashboard.summary.effectiveExpense).toBe(
      dashboard.summary.expense,
    );
  });

  it("projects loan installment when no payment at all exists (new loan)", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboard,
      { monthKey: "2026-06", scope: "personal" },
    );

    expect(dashboard.summary.effectiveExpense).toBe(
      dashboard.summary.expense + 400,
    );
  });

  it("includes loan monthly payment in effectiveFijos", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboard,
      { monthKey: "2026-06", scope: "personal" },
    );

    // effectiveFijos should include the loan installment.
    expect(dashboard.summary.effectiveFijos).toBe(400);
  });
});

describe("effectiveFijos — excludes billing_cycle recurring items", () => {
  async function setupBillingCycleData(t: ReturnType<typeof convexTest>) {
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "General",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        accountId,
        name: "Test Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 0,
        currentInstallment: 400,
        firstInstallment: 400,
        firstInstallmentDayKey: "2026-01-15",
        remainingPrincipal: 4800,
        originalPrincipal: 4800,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        name: "Cycle 2026-06-01 → 2026-07-01",
        amount: 1000,
        kind: "billing_cycle",
        frequency: "monthly",
        dayOfMonth: 1,
        interval: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
        cycleStatus: "closed",
      }),
    );

    return { userId, accountId, loanId };
  }

  it("getFinanceDashboard — effectiveFijos excludes billing_cycle recurring", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupBillingCycleData(t);
    const asUser = t.withIdentity({ subject: userId });

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboard,
      { monthKey: "2026-07", scope: "personal" },
    );

    // effectiveFijos should include the loan (400) but NOT the
    // billing_cycle recurring (1000). Before the fix, it was 1400.
    expect(dashboard.summary.effectiveFijos).toBe(400);
  });

  it("getFinanceDashboardAsOf — effectiveFijos excludes billing_cycle recurring", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupBillingCycleData(t);
    const asUser = t.withIdentity({ subject: userId });

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboardAsOf,
      { dayKey: "2026-07-15", scope: "personal" },
    );

    expect(dashboard.summary.effectiveFijos).toBe(400);
  });
});

describe("getFinanceDashboardAsOf — loan effective installment projection", () => {
  async function setupLoanData(
    t: ReturnType<typeof convexTest>,
  ): Promise<{
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    loanId: Id<"finance_loans">;
  }> {
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 1000,
        currentBalance: 1000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Loan Payment",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        accountId,
        name: "Car Loan",
        startDate: "2026-01-01",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 400,
        firstInstallment: 400,
        firstInstallmentDayKey: "2026-02-15",
        remainingPrincipal: 20000,
        originalPrincipal: 20000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    return { userId, accountId, categoryId, loanId };
  }

  it("projects loan installment when historical payment exists but not this month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, loanId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    // Historical payment from last month.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 400,
        kind: "expense",
        loanId,
        dayKey: "2026-05-15",
        occurredAt: Date.parse("2026-05-15T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboardAsOf,
      { dayKey: "2026-06-20", scope: "personal" },
    );

    // Historial payment ≠ this month's payment → installment should be projected.
    expect(dashboard.summary.effectiveExpense).toBe(
      dashboard.summary.expense + 400,
    );
    expect(dashboard.summary.effectiveNetBalance).toBe(
      dashboard.summary.effectiveIncome - dashboard.summary.effectiveExpense,
    );
  });

  it("does NOT double-count when payment exists in the current month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId, loanId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    // Payment in June, before the "as of" day.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 400,
        kind: "expense",
        categoryId,
        loanId,
        dayKey: "2026-06-15",
        occurredAt: Date.parse("2026-06-15T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboardAsOf,
      { dayKey: "2026-06-20", scope: "personal" },
    );

    expect(dashboard.summary.effectiveExpense).toBe(
      dashboard.summary.expense,
    );
  });

  it("includes loan monthly payment in effectiveFijos for AsOf dashboard", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupLoanData(t);
    const asUser = t.withIdentity({ subject: userId });

    const dashboard = await asUser.query(
      anyPublicApi["finance/dashboard"].getFinanceDashboardAsOf,
      { dayKey: "2026-06-20", scope: "personal" },
    );

    expect(dashboard.summary.effectiveFijos).toBe(400);
  });
});
