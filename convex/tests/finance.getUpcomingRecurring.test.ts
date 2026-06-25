/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { toDayKey } from "../shared/dateUtils";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type T = ReturnType<typeof convexTest>;

async function setup(
  t: T,
): Promise<{
  userId: Id<"users">;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
}> {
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
  return { userId, accountId, categoryId };
}

async function insertRecurring(
  t: T,
  overrides: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    dayOfMonth: number;
    frequency: string;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    loanId?: Id<"finance_loans">;
    isActive?: boolean;
    isDeleted?: boolean;
  },
): Promise<Id<"finance_recurring">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: overrides.userId,
      accountId: overrides.accountId,
      categoryId: overrides.categoryId,
      name: "Test Recurring",
      amount: 100,
      kind: "expense",
      frequency: overrides.frequency,
      dayOfMonth: overrides.dayOfMonth,
      ...(overrides.daysOfMonth ? { daysOfMonth: overrides.daysOfMonth } : {}),
      ...(overrides.dayOfWeek !== undefined ? { dayOfWeek: overrides.dayOfWeek } : {}),
      ...(overrides.interval !== undefined ? { interval: overrides.interval } : {}),
      ...(overrides.monthOfYear !== undefined ? { monthOfYear: overrides.monthOfYear } : {}),
      ...(overrides.loanId ? { loanId: overrides.loanId } : {}),
      hour: 9,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
      createdAt: Date.UTC(2026, 0, 1),
      updatedAt: 0,
    }),
  );
}

async function insertTx(
  t: T,
  overrides: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    dayKey: string;
    recurringId?: Id<"finance_recurring">;
    deletedAt?: number;
  },
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: overrides.userId,
      accountId: overrides.accountId,
      categoryId: overrides.categoryId,
      name: "Test Transaction",
      amount: 100,
      kind: "expense",
      dayKey: overrides.dayKey,
      occurredAt: Date.parse(overrides.dayKey + "T12:00:00Z"),
      source: "manual",
      ...(overrides.recurringId ? { recurringId: overrides.recurringId } : {}),
      ...(overrides.deletedAt !== undefined ? { deletedAt: overrides.deletedAt } : { deletedAt: undefined }),
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

/** Convenience: run getUpcomingRecurring for personal scope. */
async function queryUpcoming(
  t: T,
  userId: Id<"users">,
): Promise<{ upcoming: Array<{ nextDayKey: string; frequency: string; name: string }> }> {
  return await t
    .withIdentity({ subject: userId })
    .query(api.finance.recurring.getUpcomingRecurring, { scope: "personal" });
}

describe("getUpcomingRecurring", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty when there are no recurrings", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toEqual([]);
  });

  it("returns the next occurrence for a monthly recurring with no transactions yet", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 15 });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-15");
  });

  it("applies month-level dedup — skips current month when a manual tx exists on a different day", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const recurringId = await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 28 });
    // User creates a manual transaction on June 27 for this recurring
    await insertTx(t, { userId, accountId, categoryId, dayKey: "2026-06-27", recurringId });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    // Should skip June entirely and show July 28
    expect(result.upcoming[0].nextDayKey).toBe("2026-07-28");
  });

  it("re-shows the month when the only matching tx is soft-deleted", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const recurringId = await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 28 });
    // User created a manual transaction on June 27, then deleted it
    await insertTx(t, {
      userId, accountId, categoryId, dayKey: "2026-06-27", recurringId,
      deletedAt: Date.UTC(2026, 5, 28, 0, 0, 0, 0),
    });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    // June 28 should reappear as upcoming
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-28");
  });

  it("skips the month when a tx exists on the exact due day", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const recurringId = await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 15 });
    // User created a tx on the exact due day (cron already ran or user did it manually)
    await insertTx(t, { userId, accountId, categoryId, dayKey: "2026-06-15", recurringId });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2026-07-15");
  });

  it("semiMonthly uses exact-day dedup — other day in same month still shows", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const recurringId = await insertRecurring(t, {
      userId, accountId, categoryId, frequency: "semiMonthly", dayOfMonth: 1, daysOfMonth: [15, 30],
    });
    // User creates a tx on the 15th
    await insertTx(t, { userId, accountId, categoryId, dayKey: "2026-06-15", recurringId });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    // 30th should still show (June 15 is in the future relative to June 10 too,
    // but it has a tx, so only 30 should remain)
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-30");
  });

  it("daily recurring scans the next 14 days", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "daily", dayOfMonth: 1 });

    const result = await queryUpcoming(t, userId);
    // Should have 14 entries from June 10 to June 23
    expect(result.upcoming).toHaveLength(14);
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-10");
    expect(result.upcoming[13].nextDayKey).toBe("2026-06-23");
  });

  it("weekly recurring returns next Thursdays when dayOfWeek=4", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    // dayOfWeek=4 = Thursday. June 10, 2026 is a Wednesday.
    // Next Thursday is June 11, then June 18, 25, July 2, 9...
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "weekly", dayOfMonth: 1, dayOfWeek: 4 });

    const result = await queryUpcoming(t, userId);
    // 56 / 7 = 8 Thursdays
    expect(result.upcoming).toHaveLength(8);
    for (const entry of result.upcoming) {
      const dow = new Date(entry.nextDayKey + "T00:00:00Z").getUTCDay();
      expect(dow).toBe(4); // All should be Thursdays
    }
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-11");
    expect(result.upcoming[7].nextDayKey).toBe("2026-07-30");
  });

  it("yearly recurring with month-level dedup skips current year when a tx exists", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const recurringId = await insertRecurring(t, {
      userId, accountId, categoryId, frequency: "yearly", dayOfMonth: 20, monthOfYear: 6,
    });
    await insertTx(t, { userId, accountId, categoryId, dayKey: "2026-06-18", recurringId });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.recurring.getUpcomingRecurring, { scope: "personal", maxMonths: 24 });
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2027-06-20");
  });

  it("intervalMonths with month-level dedup skips the interval month when a tx exists", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    // interval=2 with createdAt=Jan 2026 → fires Jan, Mar, May, Jul, Sep, Nov
    const recurringId = await insertRecurring(t, {
      userId, accountId, categoryId, frequency: "intervalMonths", dayOfMonth: 15, interval: 2,
    });
    // User has a tx in July (the next interval month after June)
    await insertTx(t, { userId, accountId, categoryId, dayKey: "2026-07-10", recurringId });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    // Should skip July (month-level dedup) and show September 15
    expect(result.upcoming[0].nextDayKey).toBe("2026-09-15");
  });

  it("includes loan-linked recurrings", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Loan",
        rateType: "fixed",
        initialRate: 0,
        termMonths: 12,
        paymentDay: 15,
        startDate: "2026-01-15",
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-01-15",
        remainingPrincipal: 1000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await insertRecurring(t, {
      userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 20, loanId,
    });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-20");
  });

  it("sorts multiple recurrings by nextDayKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 28 });
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 15 });
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 5 });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(3);
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-15"); // dayOfMonth=15 → June 15
    expect(result.upcoming[1].nextDayKey).toBe("2026-06-28"); // dayOfMonth=28 → June 28
    // dayOfMonth=5 → June 5 is past → July 5
    expect(result.upcoming[2].nextDayKey).toBe("2026-07-05");
  });

  it("excludes inactive and soft-deleted recurrings", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 15, isActive: false });
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 20, isDeleted: true });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toEqual([]);
  });

  it("excludes past dates — dayOfMonth before today is skipped for the current month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    // dayOfMonth=5, today is June 10 → June 5 is past
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 5 });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2026-07-05");
  });

  it("handles dayOfMonth=0 (last day of month)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);
    // June has 30 days, so last day is June 30
    await insertRecurring(t, { userId, accountId, categoryId, frequency: "monthly", dayOfMonth: 0 });

    const result = await queryUpcoming(t, userId);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0].nextDayKey).toBe("2026-06-30");
  });
});
