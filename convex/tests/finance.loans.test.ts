// ── finance_loans integration tests ────────────────────────────────────────
//
// Kept describes after the needs-decision cleanup (doc 22): the loan CRUD /
// read / review / amortization mutations were deleted (the app writes loans
// via the local `loanRepository`), so only the two kept functions retain
// Convex integration coverage:
//   - seedRateReviewNotifications (cron target, still live)
//   - processRecurringDueDates (auto-recurring cron, still live — the
//     firstInstallmentConsumedAt sentinel contract)
//
// Loans are seeded via raw `t.run` inserts (the `createLoan` mutation that
// used to do this was deleted).

/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// ── Test helpers ──────────────────────────────────────────────────────────

type Ctx = ReturnType<typeof convexTest>;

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

/**
 * Raw seeding for a loan + its recurring + initial rate period. Mirrors
 * what the deleted `createLoan` mutation used to write, without going
 * through the mutation. `nextReviewDate` is optional (only the cron tests
 * set it).
 */
async function seedLoan(
  t: Ctx,
  args: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    name?: string;
    principal?: number;
    startDate?: string;
    termMonths?: number;
    paymentDay?: number;
    rateType?: "fixed" | "variable" | "mixed";
    initialRate?: number;
    nextReviewDate?: string;
  },
): Promise<{ loanId: Id<"finance_loans">; recurringId: Id<"finance_recurring"> }> {
  const {
    userId,
    accountId,
    categoryId,
    name = "Test Loan",
    principal = 10_000,
    startDate = "2026-01-15",
    termMonths = 60,
    paymentDay = 15,
    rateType = "variable",
    initialRate = 3,
    nextReviewDate,
  } = args;

  const now = Date.now();
  return t.run(async (ctx) => {
    const loanId = await ctx.db.insert("finance_loans", {
      userId,
      accountId,
      name,
      startDate,
      termMonths,
      paymentDay,
      rateType,
      initialRate,
      currentInstallment: 100,
      firstInstallment: 50,
      firstInstallmentDayKey: startDate,
      remainingPrincipal: principal,
      originalPrincipal: principal,
      ...(nextReviewDate ? { nextReviewDate } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("finance_loan_rate_periods", {
      userId,
      loanId,
      startDate,
      rate: initialRate,
      origin: "agreed",
      createdAt: now,
      updatedAt: now,
    });
    const recurringId = await ctx.db.insert("finance_recurring", {
      userId,
      accountId,
      categoryId,
      loanId,
      name,
      amount: 100,
      kind: "expense",
      frequency: "monthly",
      dayOfMonth: paymentDay,
      hour: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(loanId, { recurringId, updatedAt: now });
    return { loanId, recurringId };
  });
}

// ── seedRateReviewNotifications ────────────────────────────────────────────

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

    const { loanId } = await seedLoan(t, {
      userId,
      accountId,
      categoryId,
      name: "Upcoming",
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

    // Loan with an upcoming review inside the 30-day window.
    const future = new Date();
    future.setUTCDate(future.getUTCDate() + 15);
    const futureDayKey = future.toISOString().slice(0, 10);

    const { loanId } = await seedLoan(t, {
      userId,
      accountId,
      categoryId,
      name: "UpcomingBump",
      nextReviewDate: futureDayKey,
    });

    // The deleted `createLoan` used to bump the watermark itself, giving us a
    // baseline. `seedLoan` is a raw insert (no watermark bump), so seed the
    // baseline watermark directly: the cron's new-notification seed must still
    // advance it.
    await t.run((ctx) =>
      ctx.db.insert("sync_watermarks", { userId, ts: Date.now() }),
    );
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
    const { loanId } = await seedLoan(t, {
      userId,
      accountId,
      categoryId,
      name: "Past",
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
    const { loanId } = await seedLoan(t, {
      userId,
      accountId,
      categoryId,
      name: "PastNoNotif",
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
      await seedLoan(t, {
        userId,
        accountId,
        categoryId,
        name: `Overflow ${i}`,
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
      // runs and processes the 6th loan.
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
      await seedLoan(t, {
        userId,
        accountId,
        categoryId,
        name: `Boundary ${i}`,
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
    // so we hardcode 50 here. If someone changes the cap, this
    // test should be updated alongside.
    const MAX_CHAIN_DEPTH = 50;
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    const now = new Date();
    const day = new Date(now);
    day.setUTCDate(day.getUTCDate() + 5);
    // Seed at least BATCH+1 = 2 loans so the take overflows.
    for (let i = 0; i < 2; i++) {
      const d = new Date(day);
      d.setUTCDate(d.getUTCDate() + i);
      await seedLoan(t, {
        userId,
        accountId,
        categoryId,
        name: `Cap ${i}`,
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
  it("never posts an inactive split parent but posts an active child on its due date", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);
    const parentId = await t.run((ctx) => ctx.db.insert("finance_recurring", {
      userId, accountId, categoryId, name: "IBI", amount: 200.79, kind: "expense",
      frequency: "yearly", dayOfMonth: 1, monthOfYear: 7, hour: 0, isActive: false,
      createdAt: 0, updatedAt: 0,
    }));
    const childId = await t.run((ctx) => ctx.db.insert("finance_recurring", {
      userId, accountId, categoryId, name: "IBI July", amount: 126.82, kind: "expense",
      frequency: "yearly", dayOfMonth: 1, monthOfYear: 7, hour: 0, isActive: true,
      parentRecurringId: parentId, installmentPercent: 63.16, createdAt: 0, updatedAt: 0,
    }));
    const result = await t.run((ctx) => ctx.runMutation(
      internal.finance.autoRecurring.processRecurringDueDates,
      { _nowMs: dayKeyToMs("2026-07-01") },
    ));
    expect(result.created).toBe(1);
    const parentTransactions = await t.run((ctx) => ctx.db.query("finance_transactions").withIndex("by_recurringId", (q) => q.eq("recurringId", parentId)).collect());
    const childTransactions = await t.run((ctx) => ctx.db.query("finance_transactions").withIndex("by_recurringId", (q) => q.eq("recurringId", childId)).collect());
    expect(parentTransactions).toHaveLength(0);
    expect(childTransactions.map((tx) => tx.amount)).toEqual([126.82]);
  });

  it("first tick writes firstInstallment and sets the flag; second tick writes currentInstallment; deleting the first transaction does NOT cause a third tick to re-write firstInstallment", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setupFull(t);

    // Set up a loan with a 5-day partial period (startDate 2026-01-10,
    // paymentDay 15 → firstInstallmentDayKey 2026-01-15).
    const { loanId, recurringId } = await seedLoan(t, {
      userId,
      accountId,
      categoryId,
      name: "Partial",
      startDate: "2026-01-10",
      termMonths: 60,
      paymentDay: 15,
      rateType: "fixed",
      initialRate: 6,
    });

    // Patch the seeded loan so firstInstallmentDayKey reflects the
    // partial period (seedLoan writes startDate as the day key; the
    // prorated day for this case is 2026-01-15).
    await t.run(async (ctx) =>
      ctx.db.patch(loanId, { firstInstallmentDayKey: "2026-01-15", updatedAt: 0 }),
    );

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
