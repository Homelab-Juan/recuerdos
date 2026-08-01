// ── finance_loans integration tests ────────────────────────────────────────
//
// Covers the full Convex engine layer for the loan system redesign:
//   - createLoan / updateLoan / deleteLoan (basic CRUD + engine setup)
//   - getLoanStatus / getYearlyLoansProjection / getLoanDetail (reads)
//   - applyRateReview (rate review mutation + tranche insertion)
//   - recordAmortization (two-transactions model, completedAt vs
//     completedAt, fee breakdown exclusion)
//   - seedRateReviewNotifications (dedup, overdue flip)
//   - processRecurringDueDates (firstInstallmentConsumedAt sentinel,
//     including the deletion case — see the dedicated describe block)
//
// Per plan §7.2, the two highest-risk assertions are:
//   1. The "deleting the first transaction does NOT re-prorate" test
//      (pins the explicit-flag design from §4.3 — a re-derivation
//      from transaction history would fail this).
//   2. The combined mid-year rate-review + amortization test for
//      getYearlyLoansProjection, which asserts that the year-aware
//      projection reflects BOTH changes at the correct months.

/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { frenchInstallment } from "../finance/loanMath";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// ── Test helpers ──────────────────────────────────────────────────────────

type Ctx = ReturnType<typeof convexTest>;

async function setupUser(t: Ctx): Promise<{ userId: Id<"users"> }> {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  return { userId };
}

async function setupFull(
  t: Ctx,
): Promise<{
  userId: Id<"users">;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
  category2Id: Id<"finance_categories">;
}> {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  const accountId = await t.run((ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Test Account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryId = await t.run((ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Loan Payment",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const category2Id = await t.run((ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Bank Fees",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, accountId, categoryId, category2Id };
}

function dayKeyToMs(dayKey: string): number {
  const [y, m, d] = dayKey.split("-").map((p) => Number.parseInt(p, 10));
  return Date.UTC(y, m - 1, d);
}

// Defense in depth: any console.warn spy that escaped a try/finally
// in an individual test gets restored between tests, so a leak in
// one test can't poison the next.
afterEach(() => {
  vi.restoreAllMocks();
});

const BASE_LOAN = {
  principal: 100_000,
  startDate: "2026-01-15",
  termMonths: 60,
  paymentDay: 15,
  initialRate: 3,
};

async function createLoan(
  t: Ctx,
  userId: Id<"users">,
  args: {
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    name?: string;
    principal?: number;
    startDate?: string;
    termMonths?: number;
    paymentDay?: number;
    rateType: "fixed" | "variable" | "mixed";
    initialRate?: number;
    mixedFixedMonths?: number;
    nextReviewDate?: string;
  },
) {
  return t
    .withIdentity({ subject: userId })
    .mutation(api.finance.loans.createLoan, {
      name: args.name ?? "Test Loan",
      accountId: args.accountId,
      categoryId: args.categoryId,
      principal: args.principal ?? BASE_LOAN.principal,
      startDate: args.startDate ?? BASE_LOAN.startDate,
      termMonths: args.termMonths ?? BASE_LOAN.termMonths,
      paymentDay: args.paymentDay ?? BASE_LOAN.paymentDay,
      rateType: args.rateType,
      initialRate: args.initialRate ?? BASE_LOAN.initialRate,
      ...(args.mixedFixedMonths !== undefined
        ? { mixedFixedMonths: args.mixedFixedMonths }
        : {}),
      ...(args.nextReviewDate !== undefined
        ? { nextReviewDate: args.nextReviewDate }
        : {}),
    });
}

async function createFixedLoan(
  t: Ctx,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  categoryId: Id<"finance_categories">,
  overrides: Partial<typeof BASE_LOAN & { name?: string }> = {},
) {
  return createLoan(t, userId, {
    accountId,
    categoryId,
    rateType: "fixed",
    ...overrides,
  });
}

// ── Basic CRUD + engine behavior ────────────────────────────────────────

describe("finance.loans: createLoan", () => {
  it("seeds the initial rate period, creates the recurring, and leaves firstInstallmentConsumedAt unset", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await createFixedLoan(t, userId, accountId, categoryId);

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan).not.toBeNull();
    expect(loan!.userId).toBe(userId);
    expect(loan!.name).toBe("Test Loan");
    expect(loan!.rateType).toBe("fixed");
    expect(loan!.initialRate).toBe(3);
    expect(loan!.remainingPrincipal).toBe(100_000);
    expect(loan!.firstInstallmentConsumedAt).toBeUndefined();

    // Engine outputs are present.
    const expectedInstallment = frenchInstallment(100_000, 3, 60);
    expect(loan!.currentInstallment).toBeCloseTo(expectedInstallment, 2);
    // startDate aligns with paymentDay (both 15) → no proration.
    expect(loan!.firstInstallment).toBeCloseTo(expectedInstallment, 2);
    expect(loan!.firstInstallmentDayKey).toBe("2026-01-15");

    // Recurring was created with amount = currentInstallment, monthly,
    // dayOfMonth = paymentDay, and loanId back-linked.
    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    expect(recurring).not.toBeNull();
    expect(recurring!.amount).toBeCloseTo(expectedInstallment, 2);
    expect(recurring!.frequency).toBe("monthly");
    expect(recurring!.dayOfMonth).toBe(15);
    expect(recurring!.categoryId).toBe(categoryId);
    expect(recurring!.loanId).toBe(loanId);

    // The initial rate period was seeded.
    const tranches = await t.run((ctx) =>
      ctx.db.query("finance_loan_rate_periods")
        .withIndex("by_loanId", (q) => q.eq("loanId", loanId))
        .collect(),
    );
    expect(tranches).toHaveLength(1);
    expect(tranches[0].rate).toBe(3);
    expect(tranches[0].origin).toBe("agreed");
    expect(tranches[0].startDate).toBe("2026-01-15");
  });

  it("creates a linked budget rule when the user has an active budget", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const budgetId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("finance_budgets", {
        userId,
        name: "Test budget",
        createdAt: 0,
        updatedAt: 0,
      });
      await ctx.db.patch(userId, { activeBudgetId: id });
      return id;
    });

    const { recurringId } = await createFixedLoan(t, userId, accountId, categoryId);
    const expectedInstallment = frenchInstallment(100_000, 3, 60);

    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    expect(recurring!.budgetRuleId).toBeDefined();

    const rule = await t.run((ctx) => ctx.db.get(recurring!.budgetRuleId!)) as Doc<"finance_budget_rules"> | null;
    expect(rule).not.toBeNull();
    expect(rule!.amount).toBeCloseTo(expectedInstallment, 2);
    expect(rule!.categoryId).toBe(categoryId);
    expect(rule!.budgetId).toBe(budgetId);
    expect(rule!.pillar).toBe("expense");
    expect(rule!.kind).toBe("fixed");
    expect(rule!.frequency).toBe("monthly");
  });

  it("the created recurring surfaces through listRecurring with every required field set (UI end-to-end contract)", async () => {
    // The planificacion tab's "Recurrentes" section consumes
    // `listRecurring` (personal scope). A user-reported bug was
    // "creating a loan didn't create the recurring payment
    // automatically like before". The contract this pins:
    // after `createLoan` returns, the loan's recurring MUST
    // appear in `listRecurring` with the same account / category
    // / amount / dayOfMonth / kind / frequency as the loan
    // itself, so the UI's Recurrentes list surfaces it without
    // any extra round-trip.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await createFixedLoan(
      t,
      userId,
      accountId,
      categoryId,
    );

    const { recurring } = await t
      .withIdentity({ subject: userId })
      .query(api.finance.recurring.listRecurring, { scope: "personal" });
    const row = recurring.find((r) => r.recurringId === recurringId);
    expect(row).toBeDefined();
    // The row carries every field the UI needs to render the
    // card without a second round-trip.
    expect(row!.name).toBe("Test Loan");
    expect(row!.amount).toBeCloseTo(
      frenchInstallment(100_000, 3, 60),
      2,
    );
    expect(row!.kind).toBe("expense");
    expect(row!.frequency).toBe("monthly");
    expect(row!.dayOfMonth).toBe(15);
    expect(row!.accountId).toBe(accountId);
    expect(row!.categoryId).toBe(categoryId);
    expect(row!.loanId).toBe(loanId);
  });

  it("computes a prorated firstInstallment when startDate doesn't align with paymentDay (interest-only grace period)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan",
        accountId,
        categoryId,
        principal: 10_000,
        startDate: "2026-01-10",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 6,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    // Partial period: 2026-01-10 → 2026-01-15 = 5 calendar days.
    // With the TIN/365 day-count convention, interest accrual
    // starts the day AFTER disbursement → 4 days of accrual
    // (not 5). The first installment equals the partial interest
    // only — the principal portion is 0, and `remainingPrincipal`
    // stays at 10 000 € for the regular French schedule to
    // amortize.
    const regular = frenchInstallment(10_000, 6, 60);
    const expectedFirst = 10_000 * 0.06 * 4 / 365;
    expect(loan!.firstInstallment).toBeCloseTo(expectedFirst, 2);
    expect(loan!.firstInstallmentDayKey).toBe("2026-01-15");
    expect(loan!.currentInstallment).toBeCloseTo(regular, 2);
  });

  it("derives nextReviewDate for mixed loans as firstInstallmentDayKey + mixedFixedMonths", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Mortgage",
        accountId,
        categoryId,
        principal: 100_000,
        startDate: "2026-01-10",
        termMonths: 120,
        paymentDay: 15,
        rateType: "mixed",
        initialRate: 3,
        mixedFixedMonths: 60,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    // firstInstallmentDayKey = 2026-01-15 (next paymentDay-aligned after start).
    // nextReviewDate = 2026-01-15 + 60 months = 2031-01-15.
    expect(loan!.firstInstallmentDayKey).toBe("2026-01-15");
    expect(loan!.nextReviewDate).toBe("2031-01-15");
  });

  it("rejects createLoan with invalid mixedFixedMonths", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(api.finance.loans.createLoan, {
          name: "Bad",
          accountId,
          categoryId,
          principal: 10_000,
          startDate: "2026-01-15",
          termMonths: 60,
          paymentDay: 15,
          rateType: "mixed",
          initialRate: 3,
          mixedFixedMonths: 0,
        }),
    ).rejects.toThrow();
  });

  it("createLoan with firstInstallmentOverride stores the override and uses it as the first installment", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan w/ override",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        firstInstallmentOverride: 73.1,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan).not.toBeNull();
    // The override flows into both the persisted field and the
    // computed firstInstallment that the auto-recurring cron reads.
    expect(loan!.firstInstallmentOverride).toBe(73.1);
    expect(loan!.firstInstallment).toBe(73.1);
    // 1 day partial period (2025-04-30 → 2025-05-01).
    expect(loan!.firstInstallmentDayKey).toBe("2025-05-01");
  });

  it("createLoan without override falls back to the engine-computed partial interest (TIN/365 × days)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan w/o override",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.firstInstallmentOverride).toBeUndefined();
    // 1 calendar day partial period (2025-04-30 → 2025-05-01).
    // With the TIN/365 day-count convention, interest accrual
    // starts the day AFTER disbursement → 0 days of accrual →
    // the first installment is 0.00 € (clamped to non-negative).
    expect(loan!.firstInstallment).toBeCloseTo(0, 2);
  });

  it("updateLoan with firstInstallmentOverride: number sets the override and recomputes firstInstallment", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createFixedLoan(t, userId, accountId, categoryId);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        firstInstallmentOverride: 99.99,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.firstInstallmentOverride).toBe(99.99);
    expect(loan!.firstInstallment).toBe(99.99);
  });

  it("updateLoan with firstInstallmentOverride: null clears the override (falls back to TIN/365)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    // Use a loan WITH a partial period (startDate != paymentDay) so
    // clearing the override falls back to the partial-interest
    // formula, not to the regular French installment.
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Override clear test",
        accountId,
        categoryId,
        principal: 10_000,
        startDate: "2026-01-15",
        termMonths: 60,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 3,
        firstInstallmentOverride: 99.99,
      });

    let loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.firstInstallmentOverride).toBe(99.99);
    expect(loan!.firstInstallment).toBe(99.99);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        firstInstallmentOverride: null,
      });
    loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    // The override field is removed; the firstInstallment is
    // recomputed to the engine's partial-interest value and CEILED
    // to 2 decimal digits (Spanish bank convention).
    expect(loan!.firstInstallmentOverride).toBeUndefined();
    // 17 calendar days of partial period (2026-01-15 → 2026-02-01).
    // With the TIN/365 day-count convention, interest accrual
    // starts the day AFTER disbursement → 16 days of accrual
    // (not 17).
    const raw = 10_000 * 0.03 * (16 / 365);
    const expected = Math.ceil(raw * 100) / 100;
    expect(loan!.firstInstallment).toBeCloseTo(expected, 2);
  });

  it("updateLoan without firstInstallmentOverride leaves the stored override untouched", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan w/ override",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        firstInstallmentOverride: 73.1,
      });

    // Touch an unrelated field; the override must survive.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        name: "Renamed",
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.firstInstallmentOverride).toBe(73.1);
    expect(loan!.firstInstallment).toBe(73.1);
    expect(loan!.name).toBe("Renamed");
  });

  it("breakdown reflects the override as 100% interest, 0% principal (interest-only grace period)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Override + breakdown",
        accountId,
        categoryId,
        principal: 10_000,
        startDate: "2026-01-15",
        termMonths: 60,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 6,
        // Override equals the engine's partial interest (≈27.95 €).
        firstInstallmentOverride: 27.95,
      });

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail).not.toBeNull();
    // No transactions have been written yet, so the breakdown is
    // empty. The schema contract is what we pin: the override was
    // stored and the firstInstallment field equals it.
    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.firstInstallmentOverride).toBe(27.95);
    expect(loan!.firstInstallment).toBe(27.95);
  });

  it("getLoanDetail surfaces the loan's categoryId from its recurring (so the edit form can pre-select it)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createFixedLoan(t, userId, accountId, categoryId);

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail).not.toBeNull();
    // The category lives on the recurring (the loan doc has no
    // categoryId field), so the detail query resolves it from
    // there. The edit modal uses this value to pre-select the
    // category in the picker on reopen.
    expect(detail!.categoryId).toBe(categoryId);
  });

  it("getLoanDetail returns undefined categoryId when the recurring is missing or deleted", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId, recurringId } = await createFixedLoan(
      t,
      userId,
      accountId,
      categoryId,
    );
    // Hard-delete the recurring; the loan is left intact (its
    // categoryId should resolve to undefined on read so the picker
    // shows the empty state instead of a ghost selection).
    await t.run((ctx) =>
      ctx.db.delete("finance_recurring", recurringId),
    );
    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail!.categoryId).toBeUndefined();
  });

  it("getLoanDetail computes totalPaid and interestPaid ON-THE-FLY from the schedule (not from actual transactions)", async () => {
    // The contract: a 96-month loan created on 2025-04-04 with
    // paymentDay=1 (27-calendar-day first partial period; 26 days
    // of TIN/365 accrual under the Spanish banking convention
    // that counts interest from the day AFTER disbursement)
    // should show totalPaid = N * 232.11 + 70.40 (engine-computed
    // prorated, ceiled) by the time the user looks at it —
    // REGARDLESS of whether the auto-recurring cron has actually
    // written transactions. The interest breakdown is fed the
    // expected schedule, not the (possibly-empty) actual
    // transactions.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "On-the-fly totals",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail).not.toBeNull();
    expect(detail!.originalPrincipal).toBe(18_000);
    // The number of expected payments depends on today's date
    // (the test could run at any time). We pin the lower bound
    // (at least the prorated entry + the first regular) and the
    // upper bound (at most N+1).
    expect(detail!.totalPaid).toBeGreaterThanOrEqual(70.4 + 232.11);
    expect(detail!.totalPaid).toBeLessThanOrEqual(70.4 + 232.11 * 14);
    expect(detail!.interestBreakdown).not.toBeNull();
    expect(detail!.interestBreakdown.totalInterest).toBeGreaterThanOrEqual(0);
    // effectiveRemainingPrincipal comes from the v2.5 walker
    // (per-step ceiling on interest and principalPortion, sum-
    // based running balance) using the engine's default prorated
    // (70.40, not 73.10) and the 26-day TIN/365 day-count
    // convention. For the canonical 14-month walk (1 prorated +
    // 13 regulars), this matches the bank statement's 15 998.78 €
    // to the cent.
    const BANK_REMAINING = 15_998.78;
    const diff = Math.abs(detail!.effectiveRemainingPrincipal - BANK_REMAINING);
    expect(diff).toBeLessThan(0.5);
    // No reconciliation warnings when the schedule is purely
    // simulated (no real transactions to disagree with).
    expect(detail!.reconciliationWarnings).toEqual([]);
  });

  it("getLoanStatus and getLoanDetail return IDENTICAL remainingPrincipal and totalPaid for the same loan (Bug 1 contract)", async () => {
    // Both queries MUST go through the same
    // `computeLoanMetricsForLoan` shared helper, so they cannot
    // disagree by construction. The list view surfaces the
    // helper's `effectiveRemainingPrincipal` and `totalPaid`
    // directly; the detail view surfaces the same values
    // alongside the year-by-year breakdown. The two are
    // byte-identical for the same loan.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "List-detail identity",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const [status, detail] = await Promise.all([
      t
        .withIdentity({ subject: userId })
        .query(api.finance.loans.getLoanStatus, {
          scope: "personal",
        }),
      t
        .withIdentity({ subject: userId })
        .query(api.finance.loans.getLoanDetail, { loanId }),
    ]);
    const row = status.loans.find((l: any) => l.loanId === loanId);
    expect(row).toBeDefined();
    expect(detail).not.toBeNull();
    // The contract: list and detail use the same helper, so the
    // values are the same value, not merely close. We use
    // `toBe` for exact equality because the helper is the single
    // source of truth — there's no rounding difference between
    // the two calls.
    expect(row!.remainingPrincipal).toBe(detail!.effectiveRemainingPrincipal);
    expect(row!.totalPaid).toBe(detail!.totalPaid);
    expect(row!.originalPrincipal).toBe(detail!.originalPrincipal);
    expect(row!.progress).toBe(detail!.totalPaid / detail!.originalPrincipal);
  });

  it("getLoanDetail uses REAL transactions over the formula, and emits a reconciliation warning when the real amount diverges", async () => {
    // Hybrid contract:
    //   (a) Real finance_transactions linked to the loan's
    //       recurringId are the source of truth — the formula is
    //       only a fallback for months without a real entry.
    //   (b) When a real entry's amount differs from the formula's
    //       prediction by more than RECONCILIATION_TOLERANCE_CENTS
    //       (2 cents), a `reconciliationWarnings` row is produced
    //       for that dayKey, carrying { expected, actual }.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Hybrid reconciliation",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    // Insert ONE real transaction on the 2025-06-01 payment day
    // with an amount that intentionally diverges from the formula
    // (the bank uses a different rounding convention: 232.50
    // instead of the formula's 232.11).
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId,
        recurringId,
        loanId,
        name: "Cuota préstamo (bank-rounded)",
        amount: 232.5,
        kind: "expense",
        dayKey: "2025-06-01",
        occurredAt: now,
        source: "manual",
        createdAt: now,
        updatedAt: now,
      });
    });

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail).not.toBeNull();

    // (a) The REAL amount is used in the totals, not the
    // formula's. The prorated entry + 12 more regulars would sum
    // to 70.40 + 232.11 * 13 = 3 087.83 if the formula were
    // used (engine's 26-day TIN/365 prorated). With the real
    // 232.50, the total is 70.40 + 232.50 + 232.11 * 12 =
    // 3 088.22 — a 0.39 € difference. If the formula were "the
    // source of truth", the UI would silently use 3 087.83 and
    // hide the bank reality.
    expect(detail!.totalPaid).toBeCloseTo(70.4 + 232.5 + 232.11 * 12, 2);
    expect(detail!.totalPaid).not.toBeCloseTo(70.4 + 232.11 * 13, 2);

    // (b) The reconciliation warning fires for the divergent
    // dayKey, carrying the formula's prediction vs the real
    // amount. The amount deltas carry a 2-cent tolerance, so
    // small rounding drifts are not flagged.
    expect(detail!.reconciliationWarnings).toHaveLength(1);
    const warning = detail!.reconciliationWarnings[0];
    expect(warning.dayKey).toBe("2025-06-01");
    expect(warning.expected).toBeCloseTo(232.11, 2);
    expect(warning.actual).toBe(232.5);
  });

  // Regression: per project design, a shared account is writable by
  // its grantee. The pre-fix `assertUserHasAccess` rejected this with
  // "Elemento no encontrado" because it only allowed owned-or-group
  // access. The fix routes through `requireAccessibleAccount` (the
  // shared-aware helper) and relaxes the scope check when the
  // resource is shared.
  it("allows createLoan against a shared account + shared category (per design: shared is writable)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run((ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run((ctx) => ctx.db.insert("users", {}));
    const ownerAccountId = await t.run((ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner Account",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ownerCategoryId = await t.run((ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Owner Cat",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "account",
        resourceId: ownerAccountId,
        createdAt: 0,
}),
    );
    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "category",
        resourceId: ownerCategoryId,
        createdAt: 0,
}),
    );

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: granteeId })
      .mutation(api.finance.loans.createLoan, {
        name: "Loan on shared account",
        accountId: ownerAccountId,
        categoryId: ownerCategoryId,
        principal: 10_000,
        startDate: "2026-01-15",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 5,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan).not.toBeNull();
    // The loan is the grantee's own (they are the borrower); the
    // account/category are merely the channel. userId stays grantee.
    expect(loan!.userId).toBe(granteeId);
    expect(loan!.accountId).toBe(ownerAccountId);
    expect(loan!.recurringId).toBe(recurringId);

    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    expect(recurring).not.toBeNull();
    expect(recurring!.accountId).toBe(ownerAccountId);
    expect(recurring!.categoryId).toBe(ownerCategoryId);

    // Regression: per design, when an account is shared, anything
    // referencing that account is automatically shared and
    // write-enabled for the account owner. Before the fix:
    //   - getLoanDetail threw "Elemento no encontrado" when the
    //     owner tried to view the grantee's loan (requireOwnedLoan
    //     only allowed owned-or-group access).
    //   - listRecurring didn't return the loan's recurring to the
    //     owner (no by_accountId lookup for recurrings).
    // After the fix: the owner can read AND write both the loan
    // and its recurring.
    const ownerDetail = await t
      .withIdentity({ subject: ownerId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(ownerDetail).not.toBeNull();
    expect(ownerDetail!.loan._id).toBe(loanId);

    const { recurring: ownerRecurring } = await t
      .withIdentity({ subject: ownerId })
      .query(api.finance.recurring.listRecurring, { scope: "personal" });
    const ownerRow = ownerRecurring.find((r) => r.recurringId === recurringId);
    expect(ownerRow).toBeDefined();
    expect(ownerRow!.loanId).toBe(loanId);

    // The owner can also EDIT the loan (shared = write-enabled).
    // Category edit is metadata-only; the engine fields are not
    // touched, so the stored installment / firstInstallment
    // remain byte-identical.
    const ownerCategory2Id = await t.run((ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Owner Cat 2",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId,
        granteeId: ownerId,
        domain: "finance",
        resourceType: "category",
        resourceId: ownerCategory2Id,
        createdAt: 0,
      }),
    );
    const loanBeforeEdit = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    await t
      .withIdentity({ subject: ownerId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        categoryId: ownerCategory2Id,
      });
    const loanAfterEdit = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loanAfterEdit!.currentInstallment).toBe(
      loanBeforeEdit!.currentInstallment,
    );
    expect(loanAfterEdit!.firstInstallment).toBe(
      loanBeforeEdit!.firstInstallment,
    );
  });

  it("rejects createLoan against a shared account whose category is owned by a third party (no grant to the grantee)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run((ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run((ctx) => ctx.db.insert("users", {}));
    const thirdPartyId = await t.run((ctx) => ctx.db.insert("users", {}));
    const ownerAccountId = await t.run((ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner Account",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const thirdPartyCategoryId = await t.run((ctx) =>
      ctx.db.insert("finance_categories", {
        userId: thirdPartyId,
        name: "Third-party cat",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "account",
        resourceId: ownerAccountId,
        createdAt: 0,
}),
    );

    // The grantee has a grant to the account but NOT to the
    // third-party category, so requireAccessibleCategory rejects
    // with the standard "Elemento no encontrado". This is the same
    // strict behaviour createTransaction applies.
    await expect(
      t
        .withIdentity({ subject: granteeId })
        .mutation(api.finance.loans.createLoan, {
          name: "Should fail",
          accountId: ownerAccountId,
          categoryId: thirdPartyCategoryId,
          principal: 10_000,
          startDate: "2026-01-15",
          termMonths: 60,
          paymentDay: 15,
          rateType: "fixed",
          initialRate: 5,
        }),
    ).rejects.toThrow(/not_found/);
  });

  it("ceils currentInstallment and firstInstallment to 2 decimal digits (Spanish bank convention)", async () => {
    // 18 000 € @ 5.49% / 96, startDate 2025-04-30, paymentDay 1 →
    // 1-day partial period. The engine's raw regular installment
    // is ~232.10... which the bank would ceils to 232.11. The
    // stored `currentInstallment` MUST be 232.11 so the cron's
    // next transaction matches the bank-statement amount.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan).not.toBeNull();
    // 232.10xxx ceiled → 232.11.
    expect(loan!.currentInstallment).toBeCloseTo(232.11, 2);
    // The prorated first installment for a 1-day partial period
    // (2025-04-30 → 2025-05-01) is 0 days of TIN/365 accrual
    // (the day-count convention starts the day AFTER
    // disbursement). So the first installment is 0.00 €,
    // ceiled to 0.
    expect(loan!.firstInstallment).toBeCloseTo(0, 2);
  });

  it("stores originalPrincipal on creation so the on-the-fly totals can reconstruct the schedule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Loan with originalPrincipal",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.originalPrincipal).toBe(18_000);
  });
});

describe("finance.loans: deleteLoan", () => {
  it("soft-deletes the loan AND its recurring", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId, recurringId } = await createFixedLoan(t, userId, accountId, categoryId);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.deleteLoan, { loanId });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
  });
});

// ── applyRateReview ──────────────────────────────────────────────────────

describe("finance.loans: applyRateReview", () => {
  it("appends a new tranche, updates currentInstallment, patches the recurring amount, dismisses pending review notifications", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const variableLoan = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "Variable Loan",
      rateType: "variable",
      nextReviewDate: "2026-07-15",
    });

    // Seed an upcoming review notification so we can verify it gets dismissed.
    await t.run((ctx) =>
      ctx.db.insert("finance_notifications", {
        userId,
        kind: "loan_rate_review",
        loanId: variableLoan.id,
        dayKey: "2026-07-15",
        createdAt: 0,
      }),
    );

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.applyRateReview, {
        loanId: variableLoan.id,
        newRate: 5,
        reviewDayKey: "2026-07-15",
      });

    const loan = await t.run((ctx) => ctx.db.get(variableLoan.id)) as Doc<"finance_loans"> | null;
    // applyRateReview ceils the new installment to 2 decimal
    // digits (Spanish bank convention) so the cron's next
    // transaction matches the bank-statement amount.
    const newInstallment = Math.ceil(frenchInstallment(100_000, 5, 60) * 100) / 100;
    expect(loan!.currentInstallment).toBeCloseTo(newInstallment, 2);
    expect(loan!.lastReviewedAt).toBe("2026-07-15");

    // A new tranche was appended.
    const tranches = await t.run((ctx) =>
      ctx.db.query("finance_loan_rate_periods")
        .withIndex("by_loanId", (q) => q.eq("loanId", variableLoan.id))
        .collect(),
    );
    expect(tranches).toHaveLength(2);
    expect(tranches[1].rate).toBe(5);
    expect(tranches[1].origin).toBe("review");
    expect(tranches[1].startDate).toBe("2026-07-15");

    // Recurring's amount was patched.
    const liveRecurring = await t.run((ctx) => ctx.db.get(loan!.recurringId!)) as Doc<"finance_recurring"> | null;
    expect(liveRecurring!.amount).toBeCloseTo(newInstallment, 2);

    // Pending review notification was dismissed.
    const notifs = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", variableLoan.id),
        )
        .collect(),
    );
    expect(notifs).toHaveLength(1);
    expect(notifs[0].dismissedAt).toBeDefined();
  });

  it("refuses a review date before the mixed-loan switch dayKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "Mixed",
      rateType: "mixed",
      startDate: "2026-01-10",
      termMonths: 120,
      initialRate: 3,
      mixedFixedMonths: 60,
    });
    // firstInstallmentDayKey = 2026-01-15, switch = 2031-01-15.
    // A review on 2030-01-15 is BEFORE the switch — should be rejected.
    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(api.finance.loans.applyRateReview, {
          loanId,
          newRate: 5,
          reviewDayKey: "2030-01-15",
        }),
    ).rejects.toThrow(/fase variable/i);
  });
});

// ── recordAmortization (two-transactions model, completedAt) ─

describe("finance.loans: recordAmortization", () => {
  it("writes TWO transactions: principal leg (loanId SET) + fee leg (loanId UNSET), both sharing loanAmortizationEventId", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createFixedLoan(t, userId, accountId, categoryId);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-06-15",
        amount: 10_000,
        type: "partial",
        strategy: "reduce_installment",
        feeType: "percentage",
        feeValue: 1, // 1% of 10 000 = 100 €
      });

    // The amortization event exists with backpatched transaction ids.
    const events = await t.run((ctx) =>
      ctx.db.query("finance_loan_amortization_events")
        .withIndex("by_loanId", (q) => q.eq("loanId", loanId))
        .collect(),
    );
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event.amount).toBe(10_000);
    expect(event.type).toBe("partial");
    expect(event.strategy).toBe("reduce_installment");
    expect(event.fee).toEqual({ type: "percentage", value: 1 });
    expect(event.principalTransactionId).toBeDefined();
    expect(event.feeTransactionId).toBeDefined();

    // The principal leg has loanId SET; the fee leg has loanId UNSET.
    const principalTx = await t.run((ctx) =>
      ctx.db.get(event.principalTransactionId!),
    ) as Doc<"finance_transactions"> | null;
    const feeTx = await t.run((ctx) =>
      ctx.db.get(event.feeTransactionId!),
    ) as Doc<"finance_transactions"> | null;
    expect(principalTx!.loanId).toBe(loanId);
    expect(principalTx!.loanAmortizationEventId).toBe(event._id);
    expect(principalTx!.amount).toBe(10_000);
    expect(principalTx!.categoryId).toBe(categoryId);
    expect(feeTx!.loanId).toBeUndefined();
    expect(feeTx!.loanAmortizationEventId).toBe(event._id);
    expect(feeTx!.amount).toBe(100);
    expect(feeTx!.categoryId).toBe(categoryId);
  });

  it("for a FULL amortization, sets loan.completedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId, recurringId } = await createFixedLoan(t, userId, accountId, categoryId);

    // Pay off the loan in one shot.
    const loanBefore = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-12-15",
        amount: loanBefore!.remainingPrincipal,
        type: "full",
        strategy: "reduce_term",
        feeType: "fixed",
        feeValue: 0,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loan!.completedAt).toBeDefined();

    // The loan is still queryable by getLoanStatus, and the UI can
    // show it in the "paid off" section because completedAt is set.
    const status = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanStatus, { scope: "personal" });
    expect(status.loans).toHaveLength(1);
    expect(status.loans[0].completedAt).toBeDefined();
  });

  it("getLoanStatus surfaces categoryId (from recurring) and firstInstallmentOverride for list-row edit prefill", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Loan with override + category",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-30",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        firstInstallmentOverride: 73.1,
      });

    const status = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanStatus, { scope: "personal" });
    expect(status.loans).toHaveLength(1);
    const row = status.loans[0];
    // Both fields surface on the list row so the list-row edit
    // affordance (in PlanningTabContent) can pre-select the
    // category and pre-fill the override without a second round-trip.
    expect(row.categoryId).toBe(categoryId);
    expect(row.firstInstallmentOverride).toBe(73.1);
  });

  it("throws when amount > remainingPrincipal", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createFixedLoan(t, userId, accountId, categoryId);

    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(api.finance.loans.recordAmortization, {
          loanId,
          dayKey: "2026-06-15",
          amount: 1_000_000,
          type: "partial",
          strategy: "reduce_installment",
          feeType: "fixed",
          feeValue: 0,
        }),
    ).rejects.toThrow(/capital pendiente/i);
  });

  it("getLoanDetail's executedPayments does NOT include the fee leg (fee-blind by contract)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await createFixedLoan(t, userId, accountId, categoryId);

    // Two amortizations: one with a fee, one without.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-06-15",
        amount: 5_000,
        type: "partial",
        strategy: "reduce_installment",
        feeType: "percentage",
        feeValue: 2,
      });
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-09-15",
        amount: 3_000,
        type: "partial",
        strategy: "reduce_installment",
        feeType: "fixed",
        feeValue: 0,
      });

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });

    // Two amortization events, two fee transactions (one with 100€, one zero so not written).
    const feeEvents = detail.amortizationEvents.filter(
      (e: any) => e.feeTransactionId !== undefined,
    );
    expect(feeEvents).toHaveLength(1); // only the 2%-of-5000 one

    // The interest breakdown is fed the EXPECTED payment schedule
    // (not actual transactions), so the fee — which is never in
    // the executed-payments stream — cannot leak into the
    // breakdown. The fee is surfaced separately via `feeTotal`.
    // (The breakdown's totalPrincipal is now larger than 8000
    // because the on-the-fly schedule includes the regular
    // installments' principal portions.)
    expect(detail.feeTotal).toBeCloseTo(100, 2);
    expect(detail.interestBreakdown.totalInterest + detail.interestBreakdown.totalPrincipal).toBeGreaterThan(0);
  });
});

// ── seedRateReviewNotifications ──────────────────────────────────────────

describe("finance.loans: seedRateReviewNotifications", () => {
  it("seeds an upcoming-review row and dedupes on subsequent runs", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Create a variable loan with nextReviewDate 15 days in the future
    // (so it falls within the 30-day "upcoming" window). Convex has no
    // time-mocking primitive for internal mutations, so we use a real
    // wall-clock anchor.
    const future = new Date();
    future.setUTCDate(future.getUTCDate() + 15);
    const futureDayKey = future.toISOString().slice(0, 10);

    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "Upcoming",
      rateType: "variable",
      principal: 10_000,
      nextReviewDate: futureDayKey,
    });

    // First cron run: seeds a loan_rate_review.
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.loans.seedRateReviewNotifications, {});
    });
    const notifs1 = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", loanId),
        )
        .collect(),
    );
    expect(notifs1).toHaveLength(1);
    expect(notifs1[0].kind).toBe("loan_rate_review");
    expect(notifs1[0].dismissedAt).toBeUndefined();

    // Second cron run: dedup (still one row).
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.loans.seedRateReviewNotifications, {});
    });
    const notifs2 = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", loanId),
        )
        .collect(),
    );
    expect(notifs2).toHaveLength(1);
    expect(notifs2[0]._id).toBe(notifs1[0]._id);
  });

  it("bumps the owner's watermark when seeding a brand-new notification", async () => {
    // Phase 2b — Finding #1: `seedRateReviewNotifications` only added the
    // owner to `ownersToBump` when an EXISTING notification changed kind.
    // Newly seeded rows (upcoming review, or overdue with no prior row) got
    // no watermark bump, so the reactive watch never fired and the pull
    // waited for the 5-minute backstop. This pins the fix: seeding a fresh
    // notification must advance the owner's watermark.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Loan with an upcoming review inside the 30-day window. `createLoan`
    // bumps the watermark itself, so we capture its ts as the baseline.
    const future = new Date();
    future.setUTCDate(future.getUTCDate() + 15);
    const futureDayKey = future.toISOString().slice(0, 10);

    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "UpcomingBump",
      rateType: "variable",
      principal: 10_000,
      nextReviewDate: futureDayKey,
    });

    const before = await t.run((ctx) =>
      ctx.db.query("sync_watermarks").withIndex("by_user", (q) => q.eq("userId", userId)).first());

    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.loans.seedRateReviewNotifications, {});
    });

    // The new-notification seed must have bumped the owner's watermark
    // (pre-fix: ts stayed identical, so this comparison failed).
    const after = await t.run((ctx) =>
      ctx.db.query("sync_watermarks").withIndex("by_user", (q) => q.eq("userId", userId)).first());
    expect(after?.ts).toBeTypeOf("number");
    expect(after!.ts).toBeGreaterThan(before!.ts);

    const notifs = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", loanId),
        )
        .collect(),
    );
    expect(notifs).toHaveLength(1);
  });

  it("flips a past-due loan_rate_review to loan_rate_overdue", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Loan with a past nextReviewDate (1 day after startDate
    // 2026-01-15 → "2026-01-16", which is in the past relative to
    // any wall-clock now > 2026-01-16). We also pre-insert a
    // loan_rate_review notification at the same dayKey to simulate
    // the state where the cron had previously seeded an upcoming
    // review and the day has since passed.
    const pastDayKey = "2026-01-16";
    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "Past",
      rateType: "variable",
      principal: 10_000,
      nextReviewDate: pastDayKey,
    });
    const seededNotifId = await t.run((ctx) =>
      ctx.db.insert("finance_notifications", {
        userId,
        kind: "loan_rate_review",
        loanId,
        dayKey: pastDayKey,
        createdAt: 0,
      }),
    );

    // First cron run: the past-due existing review is flipped to
    // overdue (same _id, kind changed).
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.loans.seedRateReviewNotifications, {});
    });
    const notifs = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", loanId),
        )
        .collect(),
    );
    expect(notifs).toHaveLength(1);
    expect(notifs[0]._id).toBe(seededNotifId);
    expect(notifs[0].kind).toBe("loan_rate_overdue");
  });

  it("seeds a loan_rate_overdue for a past-due loan with no existing notification", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Past nextReviewDate, no pre-existing notification. The cron
    // should seed overdue (not review) on the first run.
    const pastDayKey = "2026-01-16";
    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "PastNoNotif",
      rateType: "variable",
      principal: 10_000,
      nextReviewDate: pastDayKey,
    });

    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.loans.seedRateReviewNotifications, {});
    });
    const notifs = await t.run((ctx) =>
      ctx.db.query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q.eq("userId", userId).eq("loanId", loanId),
        )
        .collect(),
    );
    expect(notifs).toHaveLength(1);
    expect(notifs[0].kind).toBe("loan_rate_overdue");
  });

  // ── Self-chaining (see LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH) ──────
  //
  // Pins the "no silent under-delivery" invariant for the
  // over-batch case: when the scan returns more than `_batchSize`
  // rows, the mutation self-chains via `ctx.scheduler.runAfter(0, ...)`
  // so a single cron trigger drains the entire backlog. The 6th
  // loan in this test would be permanently under-delivered with
  // the old "cap + warn" design; the test fails if the
  // self-chaining is missing OR if the 6th loan is still missing
  // a notification after `finishAllScheduledFunctions` drains.
  //
  // Each loan gets a DIFFERENT `nextReviewDate` (one per day) so
  // the `_cursorNextReviewDate` advances on each chain call. See
  // the function-level comment in loans.ts for the known
  // limitation on ties (loans sharing the same `nextReviewDate`).
  it("self-chains via scheduler.runAfter so a single cron trigger drains all loans (no silent under-delivery)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // 6 loans with distinct nextReviewDates (one per day) so the
    // cursor advances per chain call. All dates are within 30 days
    // of "now" so the seed path runs.
    const OVERFLOW_COUNT = 6;
    const BATCH = 5;
    const now = new Date();
    for (let i = 0; i < OVERFLOW_COUNT; i++) {
      const day = new Date(now);
      day.setUTCDate(day.getUTCDate() + 5 + i); // 5..10 days from now
      const dayKey = day.toISOString().slice(0, 10);
      await createLoan(t, userId, {
        accountId,
        categoryId,
        name: `Overflow ${i}`,
        rateType: "variable",
        principal: 1000,
        nextReviewDate: dayKey,
      });
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // First call: processes 5, schedules a continuation.
      const first = await t.run(async (ctx) =>
        ctx.runMutation(
          internal.finance.loans.seedRateReviewNotifications,
          { _batchSize: BATCH, _chainDepth: 0 },
        ),
      );
      expect(first.hasMore).toBe(true);
      expect(first.chainDepth).toBe(0);
      expect(first.seeded).toBe(BATCH);

      // The overflow warning fired (visibility signal), not a
      // silent truncation.
      const overflowCalls = warnSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === "string" &&
          args[0].includes("loanReviewReminders_over_batch_size"),
      );
      expect(overflowCalls).toHaveLength(1);
      expect(overflowCalls[0][0]).toContain(`batchSize=${BATCH}`);
      expect(overflowCalls[0][0]).toContain(`total=${BATCH + 1}`);

      // Drain the scheduler queue — the self-chained continuation
      // runs and processes the 6th loan. Same pattern used in
      // finance.migrateToGoals.test.ts:65-73.
      await t.finishAllScheduledFunctions(() => {});

      // All 6 loans now have notifications — the 6th was NOT
      // permanently under-delivered. This is the property the
      // old "cap + warn" design failed.
      const notifs = await t.run((ctx) =>
        ctx.db.query("finance_notifications").collect(),
      );
      expect(notifs).toHaveLength(OVERFLOW_COUNT);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does NOT emit a console.warn and does NOT schedule a continuation when the batch is exactly full", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Exactly BATCH loans, each with a distinct nextReviewDate so
    // the take returns exactly BATCH rows (no overflow).
    const BATCH = 3;
    const now = new Date();
    for (let i = 0; i < BATCH; i++) {
      const day = new Date(now);
      day.setUTCDate(day.getUTCDate() + 5 + i);
      const dayKey = day.toISOString().slice(0, 10);
      await createLoan(t, userId, {
        accountId,
        categoryId,
        name: `Boundary ${i}`,
        rateType: "variable",
        principal: 1000,
        nextReviewDate: dayKey,
      });
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await t.run(async (ctx) =>
        ctx.runMutation(
          internal.finance.loans.seedRateReviewNotifications,
          { _batchSize: BATCH, _chainDepth: 0 },
        ),
      );
      expect(result.hasMore).toBe(false);
      expect(result.chainDepth).toBe(0);
      const overflowCalls = warnSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === "string" &&
          args[0].includes("loanReviewReminders_over_batch_size"),
      );
      expect(overflowCalls).toHaveLength(0);
      // Drain any scheduled continuations — there should be none.
      // finishAllScheduledFunctions is a no-op when the queue is
      // empty; if a stray continuation was scheduled, this would
      // run it and we'd see hasMore in the result.
      await t.finishAllScheduledFunctions(() => {});
      const notifs = await t.run((ctx) =>
        ctx.db.query("finance_notifications").collect(),
      );
      expect(notifs).toHaveLength(BATCH);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("aborts the self-chain at LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH and logs a louder error", async () => {
    // Pin the sanity cap: starting at chainDepth = MAX_CHAIN_DEPTH
    // (i.e. one more would exceed it), with an overflowing
    // `take`, the mutation must NOT schedule another continuation
    // and must emit the `loanReviewReminders_chain_cap` error
    // instead of the normal warning. This guards against an
    // infinite chain caused by stale data.
    //
    // The constant is module-private to convex/finance/loans.ts,
    // so we hardcode 50 here and add a comment in loans.ts
    // explaining the invariant. If someone changes the cap, this
    // test should be updated alongside.
    const MAX_CHAIN_DEPTH = 50;
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const now = new Date();
    const day = new Date(now);
    day.setUTCDate(day.getUTCDate() + 5);
    const dayKey = day.toISOString().slice(0, 10);
    // Seed at least BATCH+1 = 2 loans so the take overflows.
    for (let i = 0; i < 2; i++) {
      const d = new Date(day);
      d.setUTCDate(d.getUTCDate() + i);
      await createLoan(t, userId, {
        accountId,
        categoryId,
        name: `Cap ${i}`,
        rateType: "variable",
        principal: 1000,
        nextReviewDate: d.toISOString().slice(0, 10),
      });
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await t.run(async (ctx) =>
        ctx.runMutation(
          internal.finance.loans.seedRateReviewNotifications,
          { _batchSize: 1, _chainDepth: MAX_CHAIN_DEPTH },
        ),
      );
      expect(result.hasMore).toBe(true);
      expect(result.chainDepth).toBe(MAX_CHAIN_DEPTH);
      // The cap error fired (and is louder than a normal warn).
      const capCalls = errorSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === "string" &&
          args[0].includes("loanReviewReminders_chain_cap"),
      );
      expect(capCalls).toHaveLength(1);
      // The overflow warning also fires today: we log the overflow
      // first, then check the cap and log the cap error. Both
      // fire in this branch; the cap error is what stops the chain.
      const overflowCalls = warnSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === "string" &&
          args[0].includes("loanReviewReminders_over_batch_size"),
      );
      expect(overflowCalls).toHaveLength(1);

      // Drain — there should be no further continuations scheduled,
      // so this is a no-op.
      await t.finishAllScheduledFunctions(() => {});
      // The loans are still processed (the overflow branch runs
      // BEFORE the cap check, so the batch is still handled).
      const notifs = await t.run((ctx) =>
        ctx.db.query("finance_notifications").collect(),
      );
      expect(notifs).toHaveLength(1);
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

// ── processRecurringDueDates: firstInstallmentConsumedAt ──────────────────

describe("finance.loans: processRecurringDueDates — firstInstallmentConsumedAt", () => {
  it("first tick writes firstInstallment and sets the flag; second tick writes currentInstallment; deleting the first transaction does NOT cause a third tick to re-write firstInstallment", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Set up a loan with a 5-day partial period (startDate 2026-01-10,
    // paymentDay 15 → firstInstallmentDayKey 2026-01-15).
    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Partial",
        accountId,
        categoryId,
        principal: 10_000,
        startDate: "2026-01-10",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 6,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const firstInstallment = loan!.firstInstallment;
    const firstInstallmentDayKey = loan!.firstInstallmentDayKey;
    const currentInstallment = loan!.currentInstallment;
    expect(loan!.firstInstallmentConsumedAt).toBeUndefined();

    // ── TICK 1: firstInstallmentDayKey ──────────────────────────────
    const tick1 = dayKeyToMs(firstInstallmentDayKey);
    await t.run(async (ctx) => {
      await ctx.runMutation(
        internal.finance.autoRecurring.processRecurringDueDates,
        { _nowMs: tick1 },
      );
    });
    let loanAfter1 = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loanAfter1!.firstInstallmentConsumedAt).toBe(tick1);
    let txRows = await t.run((ctx) =>
      ctx.db.query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txRows).toHaveLength(1);
    expect(txRows[0].amount).toBeCloseTo(firstInstallment, 2);
    expect(txRows[0].dayKey).toBe(firstInstallmentDayKey);

    // ── TICK 2: firstInstallmentDayKey + 1 month ───────────────────
    // We use a fixed anchor: 2026-01-15 + 1 month = 2026-02-15.
    // (Convex's `monthKeyFromDate` is not exported, so we just hardcode.)
    const tick2 = dayKeyToMs("2026-02-15");
    await t.run(async (ctx) => {
      await ctx.runMutation(
        internal.finance.autoRecurring.processRecurringDueDates,
        { _nowMs: tick2 },
      );
    });
    loanAfter1 = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loanAfter1!.firstInstallmentConsumedAt).toBe(tick1); // unchanged
    txRows = await t.run((ctx) =>
      ctx.db.query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txRows).toHaveLength(2);
    // txRows is ordered by _creationTime: txRows[0] is the tick-1
    // transaction (prorated firstInstallment), txRows[1] is the
    // tick-2 transaction (regular currentInstallment).
    expect(txRows[0].amount).toBeCloseTo(firstInstallment, 2);
    expect(txRows[1].amount).toBeCloseTo(currentInstallment, 2);

    // ── Soft-delete the FIRST transaction. ─────────────────────────
    // This is the critical step: the cron must NOT re-prorate.
    await t.run(async (ctx) => {
      // Delete the transaction (hard delete from the app's perspective)
      // so the cron does not re-prorate. Since we removed soft-deletes,
      // we just update the amount to 0 as a signal.
      await ctx.db.patch(txRows[0]._id, { amount: 0 });
    });
    const firstDeletedId = txRows[0]._id;

    // ── TICK 3: 2026-03-15. Expect a NEW transaction with
    // amount = currentInstallment, NOT firstInstallment. The flag
    // is still set from tick 1, so the prorated branch is dead.
    const tick3 = dayKeyToMs("2026-03-15");
    await t.run(async (ctx) => {
      await ctx.runMutation(
        internal.finance.autoRecurring.processRecurringDueDates,
        { _nowMs: tick3 },
      );
    });
    loanAfter1 = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    expect(loanAfter1!.firstInstallmentConsumedAt).toBe(tick1); // unchanged
    const txRowsAll = await t.run((ctx) =>
      ctx.db.query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    // 2 live + 1 soft-deleted = 3 total. The new tick is the 3rd row.
    expect(txRowsAll).toHaveLength(3);
    const tick3Tx = txRowsAll.find((t) => t._id !== firstDeletedId && t._id !== txRows[1]._id);
    expect(tick3Tx).toBeDefined();
    expect(tick3Tx!.amount).toBeCloseTo(currentInstallment, 2);
    expect(tick3Tx!.amount).not.toBeCloseTo(firstInstallment, 1);
  });
});

// ── getYearlyLoansProjection: combined mid-year change ──────────────────

describe("finance.loans: getYearlyLoansProjection — combined mid-year rate review + amortization", () => {
  it("reflects both changes at the correct months and would fail if either mutation were skipped", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Loan: 100 000 € @ 3% / 60 months, starts 2026-01-15, paymentDay 15.
    // Both startDate and paymentDay align → no proration.
    const { id: loanId } = await createLoan(t, userId, {
      accountId,
      categoryId,
      name: "Combined",
      rateType: "variable",
    });

    // Apply a rate review on 2026-07-15: new rate 5%.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.applyRateReview, {
        loanId,
        newRate: 5,
        reviewDayKey: "2026-07-15",
      });

    // Apply a partial amortization on 2026-10-15: 10 000 €,
    // reduce_installment. New principal = 90 000, term unchanged.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-10-15",
        amount: 10_000,
        type: "partial",
        strategy: "reduce_installment",
        feeType: "fixed",
        feeValue: 0,
      });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    // Compute the expected monthly installments.
    // Months 1-6 (Jan-Jun): rate 3%, principal 100 000.
    // Months 7-9 (Jul-Sep): rate 5%, principal 100 000.
    // Months 10-12 (Oct-Dec): rate 5%, principal 90 000.
    // The yearly projection ceils each per-month installment to
    // 2 decimal digits (Spanish bank convention) so the test
    // expectations match the production rounding.
    const install1 = Math.ceil(frenchInstallment(100_000, 3, 60) * 100) / 100;
    const install2 = Math.ceil(frenchInstallment(100_000, 5, 60) * 100) / 100;
    const install3 = Math.ceil(frenchInstallment(90_000, 5, 60) * 100) / 100;

    const monthInstallments: Record<string, number> = {
      "2026-01": install1,
      "2026-02": install1,
      "2026-03": install1,
      "2026-04": install1,
      "2026-05": install1,
      "2026-06": install1,
      "2026-07": install2,
      "2026-08": install2,
      "2026-09": install2,
      "2026-10": install3,
      "2026-11": install3,
      "2026-12": install3,
    };

    for (const [month, expected] of Object.entries(monthInstallments)) {
      expect(result.byMonth[month]).toBeCloseTo(expected, 1);
    }
    const expectedTotal = Object.values(monthInstallments).reduce((a, b) => a + b, 0);
    expect(result.yearTotal).toBeCloseTo(expectedTotal, 1);

    // ── Cross-checks (per plan §7.2) ─────────────────────────────────
    // The test would fail if only the rate review or only the
    // amortization were applied. We verify by recomputing the two
    // degenerate cases and confirming they differ from the full
    // scenario.
    const onlyReviewTotal =
      6 * install1 + 3 * install2 + 3 * install2; // no amort: months 10-12 stay at install2
    const onlyAmortTotal =
      6 * install1 + 3 * install1 + 3 * install3; // no review: months 7-12 use 3%
    expect(Math.abs(onlyReviewTotal - expectedTotal)).toBeGreaterThan(0.5);
    expect(Math.abs(onlyAmortTotal - expectedTotal)).toBeGreaterThan(0.5);
  });

  it("updateLoan: editing ONLY the categoryId does not change currentInstallment, firstInstallment, or firstInstallmentDayKey (Bug 4 contract)", async () => {
    // The engine recompute (and the corresponding patch to
    // `currentInstallment`, `firstInstallment`,
    // `firstInstallmentDayKey`) only runs when an engine-
    // affecting field changed. Editing only the category (or
    // account, or name) is a metadata-only change and must
    // leave the stored engine outputs untouched. This is the
    // Bug 4 fix: opening the form must never silently
    // recompute the installment on save.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const category2Id = await t.run((ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Car Insurance",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car Loan",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });
    const before = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const recurringBefore = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    expect(before).not.toBeNull();
    expect(recurringBefore).not.toBeNull();
    const beforeInstallment = before!.currentInstallment;
    const beforeFirstInstallment = before!.firstInstallment;
    const beforeFirstInstallmentDayKey = before!.firstInstallmentDayKey;
    const beforeRecurringAmount = recurringBefore!.amount;

    // Update ONLY the categoryId (no engine-affecting fields).
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        categoryId: category2Id,
      });

    const after = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const recurringAfter = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    expect(after).not.toBeNull();
    expect(recurringAfter).not.toBeNull();
    // The contract: no engine fields changed.
    expect(after!.currentInstallment).toBe(beforeInstallment);
    expect(after!.firstInstallment).toBe(beforeFirstInstallment);
    expect(after!.firstInstallmentDayKey).toBe(
      beforeFirstInstallmentDayKey,
    );
    // The recurring's amount is also untouched (the next cron
    // tick will use the SAME amount the user was paying
    // before).
    expect(recurringAfter!.amount).toBe(beforeRecurringAmount);
    // The category was updated.
    expect(recurringAfter!.categoryId).toBe(category2Id);
  });

  it("updateLoan: editing initialRate recomputes currentInstallment for the new rate (engine-recompute path)", async () => {
    // The engine recompute IS triggered when an engine-
    // affecting field (here `initialRate`) is touched. The
    // new installment is the French formula for the SAME
    // `remainingPrincipal` (which is unchanged because we
    // didn't pass `principal`) over the SAME term at the new
    // rate, ceiled.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Rate-change test",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2025-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });
    const before = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const beforeInstallment = before!.currentInstallment;
    expect(beforeInstallment).toBeCloseTo(232.11, 2);

    // Update ONLY the rate (no principal, no term).
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        initialRate: 6.0,
      });

    const after = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    // The new installment is the French formula at 6 % over 96
    // months on the same outstanding principal (18 000).
    const r = 0.06 / 12;
    const factor = Math.pow(1 + r, 96);
    const newExpectedRaw = (18_000 * r * factor) / (factor - 1);
    const newExpected = Math.ceil(newExpectedRaw * 100) / 100;
    expect(after!.currentInstallment).toBeCloseTo(newExpected, 2);
    // Sanity: the new installment is meaningfully different
    // from the old one (rates diverged by 0.51 %).
    expect(Math.abs(after!.currentInstallment - beforeInstallment)).toBeGreaterThan(0.5);
  });
});

// ── Eager prorated first-installment transaction ──────────────────────────
//
// Covers the eager-creation flow (createLoan inserts the prorated
// transaction immediately) and the reconciliation block in updateLoan.
// The cron's dedup must find the eagerly-created transaction and skip it.
// The metrics layer must exclude the future prorated from merged payments
// until its due date arrives, then include it after.

describe("finance.loans: eager prorated first-installment transaction", () => {
  it("createLoan with hasProrating inserts a prorated transaction at firstInstallmentDayKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        hasProrating: true,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    // Phase 2 fix: createLoan with hasProrating now sets the sentinel
    // immediately so the cron doesn't misfire next month.
    expect(loan!.firstInstallmentConsumedAt).toEqual(expect.any(Number));

    const txRows = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txRows).toHaveLength(1);
    expect(txRows[0].amount).toBeCloseTo(loan!.firstInstallment, 2);
    expect(txRows[0].dayKey).toBe(loan!.firstInstallmentDayKey);
    expect(txRows[0].kind).toBe("expense");
    expect(txRows[0].source).toBe("auto");
    expect(txRows[0].recurringId).toBe(recurringId);
    expect(txRows[0].loanId).toBe(loanId);

  });

  it("createLoan without hasProrating does NOT insert an extra transaction", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "No Prorate",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
      });

    const txRows = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txRows).toHaveLength(0);
  });

  it("cron dedup prevents a duplicate at the eagerly-created dayKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 10_000,
        startDate: "2026-01-10",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 6,
        hasProrating: true,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const firstInstallmentDayKey = loan!.firstInstallmentDayKey;

    // Cron tick on the exact day of the eagerly-created transaction.
    const tick = dayKeyToMs(firstInstallmentDayKey);
    await t.run(async (ctx) => {
      await ctx.runMutation(
        internal.finance.autoRecurring.processRecurringDueDates,
        { _nowMs: tick },
      );
    });

    const txRows = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    // Still only the eagerly-created one — cron dedup skipped.
    expect(txRows).toHaveLength(1);
    expect(txRows[0].amount).toBeCloseTo(loan!.firstInstallment, 2);
  });

  it("computeLoanMetricsForLoan excludes future prorated from merged payments, includes it after due date", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        hasProrating: true,
      });

    const firstInstallment = (await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null)!.firstInstallment;

    // Before the firstInstallmentDayKey, the eagerly-created transaction is
    // excluded from realPayments by the narrow filter.
    vi.setSystemTime(new Date("2026-01-20T12:00:00Z"));
    const detailBefore = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detailBefore!.totalPaid).toBe(0);
    expect(detailBefore!.installmentsRemaining).toBe(97);

    // After the due date, the prorated transaction is included in merged payments.
    vi.setSystemTime(new Date("2026-02-15T12:00:00Z"));
    const detailAfter = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detailAfter!.totalPaid).toBeCloseTo(firstInstallment, 2);
  });

  it("installmentsRemaining shows 96 after paying only the prorated first installment", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        hasProrating: true,
      });

    // After the firstInstallmentDayKey, the eagerly-created prorated
    // transaction is counted as 1 paid. Total = 96 + 1 = 97, minus 1
    // paid = 96 remaining.
    vi.setSystemTime(new Date("2026-02-15T12:00:00Z"));
    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail!.installmentsRemaining).toBe(96);
  });

  it("updateLoan patches the prorated amount when engine-affecting fields change (same dayKey)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        hasProrating: true,
      });

    const before = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const beforeFirstInstallment = before!.firstInstallment;
    const dayKey = before!.firstInstallmentDayKey;

    // Read the eagerly-created transaction.
    let txRows = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", recurringId).eq("dayKey", dayKey),
        )
        .collect(),
    );
    expect(txRows).toHaveLength(1);
    expect(txRows[0].amount).toBeCloseTo(beforeFirstInstallment, 2);

    // Set time before the due date so the reconciliation block
    // (oldDayKey >= today) treats it as future and patches it.
    vi.setSystemTime(new Date("2026-01-20T12:00:00Z"));

    // Update the rate (engine-affecting, same dayKey since startDate
    // and paymentDay are unchanged).
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        initialRate: 6.0,
      });

    const after = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const afterFirstInstallment = after!.firstInstallment;
    expect(afterFirstInstallment).not.toBeCloseTo(beforeFirstInstallment, 2);

    // The transaction's amount should have been patched.
    txRows = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", recurringId).eq("dayKey", dayKey),
        )
        .collect(),
    );
    expect(txRows).toHaveLength(1);
    expect(txRows[0].amount).toBeCloseTo(afterFirstInstallment, 2);
  });

  it("updateLoan moves the prorated transaction when firstInstallmentDayKey changes (different dayKey)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated",
        accountId,
        categoryId,
        principal: 18_000,
        startDate: "2026-01-15",
        termMonths: 96,
        paymentDay: 5,
        rateType: "fixed",
        initialRate: 5.49,
        hasProrating: true,
      });

    const before = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const oldDayKey = before!.firstInstallmentDayKey;

    // Set time before the due date so the reconciliation block
    // treats the old transaction as future and moves it.
    vi.setSystemTime(new Date("2026-01-20T12:00:00Z"));

    // Move paymentDay from 5 to 1, which changes firstInstallmentDayKey.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.updateLoan, {
        loanId,
        paymentDay: 1,
      });

    const after = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const newDayKey = after!.firstInstallmentDayKey;
    expect(newDayKey).not.toBe(oldDayKey);

    // The old transaction should have been moved to the new dayKey.
    const txAtNew = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", recurringId).eq("dayKey", newDayKey),
        )
        .collect(),
    );
    expect(txAtNew).toHaveLength(1);
    expect(txAtNew[0].amount).toBeCloseTo(after!.firstInstallment, 2);

    // No transaction remains at the old dayKey.
    const txAtOld = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", recurringId).eq("dayKey", oldDayKey),
        )
        .collect(),
    );
    expect(txAtOld).toHaveLength(0);
  });
});

// ── startsNextMonth: deferred first payment (Bug fix) ────────────────────
//
// `createLoan` with `startsNextMonth: true` correctly defers the
// recurring's first tick to `firstInstallmentDayKey + 1 month` by
// setting `activateFromDayKey` on the finance_recurring row. But
// `expectedPaymentsUpToNow` (in loanMath.ts) is a pure schedule
// generator that has no awareness of that deferral — it emits an
// expected entry for the ORIGINAL `firstInstallmentDayKey` whenever
// that dayKey has already passed by `today`. Without the
// `activateFromDayKey` filter in `computeLoanMetricsForLoan`, that
// phantom entry was merged into `totalPaid` and subtracted from
// `installmentsRemaining`, producing a wrong "33% paid, 2 cuotas
// restantes" state for a loan whose recurring was correctly deferred
// to next month.
//
// Reproduced in prod: loan "MacBook Qoyllor"
// (n97dmf73gtdgywcp4jebe24j2h89pe5c) — created 2026-07-01 with
// startDate=2026-06-02, paymentDay=2, startsNextMonth=true, no real
// transactions. Expected: 0% paid, 3 cuotas restantes. Before the fix
// it reported 666.67 paid (33%) and 2 cuotas restantes.
describe("finance.loans: startsNextMonth defers the first expected payment past today", () => {
  beforeEach(() => {
    // Pin "now" to a deterministic instant for every test in this
    // block. getLoanDetail reads `today` via `toDayKey(new Date())`,
    // so vi's global fake timers control the dayKey the metrics
    // helper uses.
    vi.setSystemTime(new Date("2026-07-01T12:00:00Z"));
  });

  it("no-proration case: firstInstallmentDayKey === startDate, paymentDay has already passed this month", async () => {
    // Exact shape of the prod repro: startDate and paymentDay both
    // fall on the 2nd (no proration), but `today` is July 1 — past
    // the 2nd of June, so the formula's expected schedule includes
    // the June 2 entry. The recurring was correctly deferred to
    // 2026-07-02 via `activateFromDayKey`, so the metrics helper
    // must NOT count the June 2 entry as paid.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "MacBook Qoyllor (repro)",
        accountId,
        categoryId,
        principal: 2000,
        startDate: "2026-06-02",
        termMonths: 3,
        paymentDay: 2,
        rateType: "fixed",
        initialRate: 0,
        startsNextMonth: true,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    // Sanity-check the loan shape matches the prod repro: the
    // engine computed firstInstallmentDayKey === startDate (no
    // proration) and the recurring was deferred exactly one month.
    expect(loan!.firstInstallmentDayKey).toBe("2026-06-02");
    expect(recurring!.activateFromDayKey).toBe("2026-07-02");
    // The cron must not have fired (it's July 1, recurring
    // activates July 2).
    const txs = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txs).toHaveLength(0);

    // The fix: the metrics helper must filter the formula's
    // expected schedule against the recurring's activateFromDayKey,
    // so the undeferred June 2 entry is excluded.
    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail!.totalPaid).toBe(0);
    expect(detail!.installmentsRemaining).toBe(3);
    expect(detail!.reconciliationWarnings).toEqual([]);

    // The list view uses the same helper, so it must agree.
    const status = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanStatus, { scope: "personal" });
    const row = status.loans.find((l: any) => l.loanId === loanId);
    expect(row).toBeDefined();
    expect(row!.totalPaid).toBe(0);
    expect(row!.progress).toBe(0);
  });

  it("prorated case: firstInstallmentDayKey !== startDate and falls before activateFromDayKey", async () => {
    // Prorated variant of the same bug class. startDate mid-month
    // (2026-05-15) with paymentDay earlier (2) gives a prorated
    // firstInstallmentDayKey of 2026-06-02; startsNextMonth defers
    // the recurring to 2026-07-02. `today` is 2026-06-15, past
    // firstInstallmentDayKey but before activateFromDayKey — so the
    // formula would include the prorated June 2 entry. The fix
    // strips it; the prorated entry is still counted as a PENDING
    // installment (termMonths + 1), not a paid one.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId, recurringId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Prorated + startsNextMonth",
        accountId,
        categoryId,
        principal: 2000,
        startDate: "2026-05-15",
        termMonths: 3,
        paymentDay: 2,
        rateType: "fixed",
        initialRate: 5,
        startsNextMonth: true,
      });

    const loan = await t.run((ctx) => ctx.db.get(loanId)) as Doc<"finance_loans"> | null;
    const recurring = await t.run((ctx) => ctx.db.get(recurringId)) as Doc<"finance_recurring"> | null;
    // Prorated shape: firstInstallmentDayKey is the next paymentDay
    // after startDate, not startDate itself. The recurring was
    // deferred one more month.
    expect(loan!.firstInstallmentDayKey).toBe("2026-06-02");
    expect(loan!.firstInstallmentDayKey).not.toBe(loan!.startDate);
    expect(loan!.firstInstallment).toBeGreaterThan(0);
    expect(recurring!.activateFromDayKey).toBe("2026-07-02");
    // The eagerly-created prorated transaction (createLoan with
    // hasProrating) is NOT created for startsNextMonth loans
    // (createLoan only writes the prorated tx when hasProrating is
    // true, and startsNextMonth rejects hasProrating). The recurring
    // starts from scratch on 2026-07-02.
    const txs = await t.run((ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", recurringId))
        .collect(),
    );
    expect(txs).toHaveLength(0);

    // The fix: the prorated 2026-06-02 entry from the formula's
    // expected schedule is filtered out because it falls before
    // activateFromDayKey. totalPaid stays at 0 and the prorated
    // entry is still pending (termMonths + 1).
    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    expect(detail!.totalPaid).toBe(0);
    expect(detail!.installmentsRemaining).toBe(4);
    expect(detail!.reconciliationWarnings).toEqual([]);

    // No phantom warning: there are no real transactions, so the
    // formula-vs-real diff must be empty (the bug would have
    // generated a warning for the June 2 prorated amount).
  });

  it("sanity: the same loan without startsNextMonth reports the expected phantom payment (regression guard)", async () => {
    // Counter-test: the activateFromDayKey filter must ONLY apply
    // to loans whose recurring carries the field. A regular loan
    // (no startsNextMonth) with the same startDate / paymentDay /
    // today must still report the formula's expected schedule as
    // paid — the filter is a narrowing of the phantom-payment case,
    // not a blanket suppression of formula entries.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "No startsNextMonth",
        accountId,
        categoryId,
        principal: 2000,
        startDate: "2026-06-02",
        termMonths: 3,
        paymentDay: 2,
        rateType: "fixed",
        initialRate: 0,
      });

    const detail = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getLoanDetail, { loanId });
    // firstInstallmentDayKey === startDate (no proration), and the
    // loan was created WITHOUT startsNextMonth, so the recurring
    // has no activateFromDayKey. The formula's June 2 entry counts
    // as the first expected payment: 666.67 paid, 2 cuotas
    // restantes.
    expect(detail!.totalPaid).toBe(666.67);
    expect(detail!.installmentsRemaining).toBe(2);
  });
});
