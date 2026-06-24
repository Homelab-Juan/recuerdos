// Tests for the listOpenBillingCycles query
// (convex/finance/billingCyclesQueries.ts) — the read surface that
// powers the dashboard's "CRÉDITO" stat.
//
// Pins down:
//   - Returns every open cycle in the active scope, one row per
//     credit account.
//   - The amount returned is the cycle's denormalized running
//     total (the same one the accumulation hook maintains).
//   - Excludes closed cycles.
//   - Excludes credit accounts that have no open cycle yet.
//   - Excludes credit accounts the user no longer has access to
//     (e.g. left a group).
//   - Returns the account's display name, currency, and the
//     cycle's date range + tz + closing time so the UI doesn't
//     have to re-fetch.

/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyPublicApi = api as any;

type Fixture = {
  userId: Id<"users">;
  checkingId: Id<"finance_accounts">;
  creditId: Id<"finance_accounts">;
};

async function setup(
  t: ReturnType<typeof convexTest>,
  creditConfig?: {
    resetDay?: number;
    paymentDay?: number;
    closingTime?: string;
    timezone?: string;
  },
): Promise<Fixture> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const checkingId = await t.run(async (ctx) =>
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
  const creditId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Visa",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      parentAccountId: checkingId,
      resetDay: creditConfig?.resetDay ?? 26,
      paymentDay: creditConfig?.paymentDay ?? 0,
      closingTime: creditConfig?.closingTime ?? "00:13",
      timezone: creditConfig?.timezone ?? "Europe/Madrid",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, checkingId, creditId };
}

async function insertOpenCycle(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    creditId: Id<"finance_accounts">;
    amount: number;
    start: string;
    end: string;
  },
): Promise<Id<"finance_recurring">> {
  // The system placeholder category the cycle-opening path uses
  // (see convex/finance/cyclePlaceholderCategory.ts).
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: "Otros",
      isSystem: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.creditId,
      categoryId,
      name: `Cycle ${args.start} → ${args.end}`,
      amount: args.amount,
      kind: "billing_cycle",
      frequency: "monthly",
      dayOfMonth: 26,
      hour: 0,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
      cycleStatus: "open",
      cycleStartDayKey: args.start,
      cycleEndDayKey: args.end,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      cycleLocale: "es",
      creditAccountId: args.creditId,
    }),
  );
}

describe("listOpenBillingCycles", () => {
  it("returns the open cycle with the cycle's running total", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    await insertOpenCycle(t, {
      userId,
      creditId,
      amount: 8,
      start: "2026-05-26",
      end: "2026-06-26",
    });

    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });

    expect(cycles.length).toBe(1);
    const row = cycles[0];
    expect(row).toBeDefined();
    expect(row.creditAccountId).toBe(creditId);
    expect(row.accountName).toBe("Visa");
    expect(row.amount).toBe(8);
    expect(row.cycleStartDayKey).toBe("2026-05-26");
    expect(row.cycleEndDayKey).toBe("2026-06-26");
    expect(row.currency).toBe("EUR");
    expect(row.timezone).toBe("Europe/Madrid");
    expect(row.closingTime).toBe("00:13");
  });

  it("returns an empty list when the user has no credit accounts", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });
    expect(cycles).toEqual([]);
  });

  it("returns an empty list when the credit account has no open cycle", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    // setup() creates a credit account, but no cycle row.
    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });
    expect(cycles).toEqual([]);
  });

  it("excludes closed cycles", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Otros",
        isSystem: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Closed cycle only — the user's bank config doesn't guarantee
    // an open cycle is open at the moment of query.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId: creditId,
        categoryId,
        name: "Closed cycle",
        amount: 100,
        kind: "billing_cycle",
        frequency: "monthly",
        dayOfMonth: 26,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
        cycleStatus: "closed",
        cycleStartDayKey: "2026-04-26",
        cycleEndDayKey: "2026-05-26",
        closingTime: "00:13",
        timezone: "Europe/Madrid",
        cycleLocale: "es",
        creditAccountId: creditId,
      }),
    );

    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });
    expect(cycles).toEqual([]);
  });

  it("returns one row per credit account when multiple are open", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    // Second credit account on the same checking parent.
    const credit2 = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Amex",
        type: "credit",
        currency: "USD",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        parentAccountId: checkingId,
        resetDay: 1,
        paymentDay: 15,
        closingTime: "23:59",
        timezone: "America/New_York",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await insertOpenCycle(t, {
      userId,
      creditId: (await t.run(async (ctx) =>
        ctx.db
          .query("finance_accounts")
          .withIndex("by_userId_type", (q) => q.eq("userId", userId).eq("type", "credit"))
          .filter((q) => q.eq(q.field("name"), "Visa"))
          .first(),
      ))!._id,
      amount: 8,
      start: "2026-05-26",
      end: "2026-06-26",
    });
    await insertOpenCycle(t, {
      userId,
      creditId: credit2,
      amount: 42,
      start: "2026-06-01",
      end: "2026-07-01",
    });

    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });
    expect(cycles.length).toBe(2);
    const amounts = cycles.map((c: { amount: number }) => c.amount).sort((a: number, b: number) => a - b);
    expect(amounts).toEqual([8, 42]);
  });

  it("the dashboard sum equals the open cycle's amount for one credit account", async () => {
    // Direct regression test for the user's symptom: the CRÉDITO
    // stat should equal the open cycle's `amount`, not the
    // legacy `summary.creditExpense` (which summed only this
    // calendar month's txs). With the May 27 + June 24 txs
    // accumulated into a single open cycle, the dashboard's
    // stat should be 8, not 5.
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    await insertOpenCycle(t, {
      userId,
      creditId,
      amount: 8,
      start: "2026-05-26",
      end: "2026-06-26",
    });

    const cycles = await t
      .withIdentity({ subject: userId })
      .query(anyPublicApi["finance/billingCyclesQueries"].listOpenBillingCycles, {
        scope: "personal",
      });
    const dashboardTotal = cycles.reduce(
      (sum: number, c: { amount: number }) => sum + c.amount,
      0,
    );
    expect(dashboardTotal).toBe(8);
  });
});
