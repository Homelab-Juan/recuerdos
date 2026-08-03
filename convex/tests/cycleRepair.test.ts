/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  dayKeyToUtcMsInTz,
  getCycleForDate,
  type CycleConfig,
} from "../finance/billingCycles";
import { ensureCreditCardCycle } from "../finance/cycleRepair";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

const CONFIG: CycleConfig = {
  resetDay: 26,
  paymentDay: 0,
  closingTime: "04:00",
  timezone: "Europe/Madrid",
};

function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

async function setup(t: ReturnType<typeof convexTest>) {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "General",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const checkingId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const creditId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Tarjeta",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
      parentAccountId: checkingId,
      paymentDay: CONFIG.paymentDay,
      resetDay: CONFIG.resetDay,
      closingTime: CONFIG.closingTime,
      timezone: CONFIG.timezone,
    }),
  );
  return { userId, categoryId, checkingId, creditId };
}

function seedCreditTransaction(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    creditId: Id<"finance_accounts">;
    dayKey: string;
    amount: number;
    kind?: "expense" | "initial_balance" | "income";
  },
) {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: args.userId,
      accountId: args.creditId,
      amount: args.amount,
      kind: args.kind ?? "expense",
      dayKey: args.dayKey,
      occurredAt: dayKeyToUtcMsInTz(args.dayKey, CONFIG.timezone),
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function previousCycleForNow(): Promise<{
  current: ReturnType<typeof getCycleForDate>;
  previous: ReturnType<typeof getCycleForDate>;
}> {
  const current = getCycleForDate(CONFIG, Date.now());
  const prevAnchorMs = dayKeyToUtcMsInTz(current.cycleStartDayKey, CONFIG.timezone) - 1;
  const previous = getCycleForDate(CONFIG, prevAnchorMs);
  return { current, previous };
}

describe("repairBillingCycle", () => {
  it("reconstructs a missed closed cycle + auto payment and opens the current cycle", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);
    const { current, previous } = await previousCycleForNow();

    // A real card transaction in the missed previous cycle (e.g. 07-25
    // for a resetDay=26 card), plus its finance_account_balances debt so
    // the credit-side adjust is observable.
    seedCreditTransaction(t, {
      userId,
      creditId,
      dayKey: addDays(previous.cycleEndDayKey, -1),
      amount: 1514.7,
      kind: "initial_balance",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_account_balances", {
        accountId: creditId,
        movement: -1514.7,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });

    expect(result.status).toBe("reconstructed");
    if (result.status !== "reconstructed") return;
    expect(result.paymentAmount).toBe(1514.7);
    expect(result.cycleStartDayKey).toBe(current.cycleStartDayKey);
    expect(result.cycleEndDayKey).toBe(current.cycleEndDayKey);

    // One closed cycle with the accumulated amount.
    const closedCycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "closed"),
        )
        .collect(),
    );
    expect(closedCycles).toHaveLength(1);
    expect(closedCycles[0].cycleStartDayKey).toBe(previous.cycleStartDayKey);
    expect(closedCycles[0].cycleEndDayKey).toBe(previous.cycleEndDayKey);
    expect(closedCycles[0].amount).toBe(1514.7);

    // One open cycle — the current one.
    const openCycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"),
        )
        .collect(),
    );
    expect(openCycles).toHaveLength(1);
    expect(openCycles[0].cycleStartDayKey).toBe(current.cycleStartDayKey);

    // The auto payment exists in checking, linked to the closed cycle,
    // with the cycle amount.
    const paymentTxs = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_user_account_time", (q) =>
          q.eq("userId", userId).eq("accountId", checkingId),
        )
        .collect(),
    );
    const payment = paymentTxs.find(
      (tx) => tx.recurringId === closedCycles[0]._id,
    );
    expect(payment).toBeDefined();
    expect(payment?.amount).toBe(1514.7);
    expect(payment?.kind).toBe("expense");
    expect(payment?.creditCardPaymentCreditAccountId).toBe(creditId);
    expect(payment?.dayKey).toBe(previous.cycleEndDayKey);

    // Credit-side debt was cleared by the payment (movement −1514.7 + 1514.7).
    const balance = await t.run(async (ctx) =>
      ctx.db
        .query("finance_account_balances")
        .withIndex("by_account", (q) => q.eq("accountId", creditId))
        .unique(),
    );
    expect(balance?.movement).toBe(0);

    // The checking side was debited by the payment through the write trigger.
    const checkingBalance = await t.run(async (ctx) =>
      ctx.db
        .query("finance_account_balances")
        .withIndex("by_account", (q) => q.eq("accountId", checkingId))
        .unique(),
    );
    expect(checkingBalance?.movement).toBe(-1514.7);
  });

  it("is idempotent: a second repair does not duplicate cycles or payments", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    const { previous } = await previousCycleForNow();

    seedCreditTransaction(t, {
      userId,
      creditId,
      dayKey: addDays(previous.cycleEndDayKey, -1),
      amount: 500,
    });

    const first = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });
    expect(first.status).toBe("reconstructed");

    const second = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });
    expect(second.status).toBe("current");

    const cycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
          q.eq("creditAccountId", creditId),
        )
        .collect(),
    );
    expect(cycles.filter((c) => c.cycleStatus === "closed")).toHaveLength(1);
    expect(cycles.filter((c) => c.cycleStatus === "open")).toHaveLength(1);

    const payments = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(payments.filter((tx) => tx.source === "auto")).toHaveLength(1);
  });

  it("opens the current cycle for a fresh credit account with no card activity", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });

    expect(result.status).toBe("opened");
    const openCycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"),
        )
        .collect(),
    );
    expect(openCycles).toHaveLength(1);
    // No phantom closed cycle or auto payment for a fresh account.
    const closedCycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "closed"),
        )
        .collect(),
    );
    expect(closedCycles).toHaveLength(0);
    const payments = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(payments.filter((tx) => tx.source === "auto")).toHaveLength(0);
  });

  it("does not reconstruct twice when a closed cycle already exists", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setup(t);
    const { previous } = await previousCycleForNow();

    seedCreditTransaction(t, {
      userId,
      creditId,
      dayKey: addDays(previous.cycleEndDayKey, -1),
      amount: 300,
    });

    // First repair reconstructs the missed cycle.
    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });

    // Simulate a rebuild-from-backup where the closed cycle exists but the
    // open one was lost: delete the open cycle, then repair again.
    await t.run(async (ctx) => {
      const open = await ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"),
        )
        .first();
      if (open) await ctx.db.delete("finance_recurring", open._id);
    });

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });

    expect(result.status).toBe("opened");
    const closedCycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "closed"),
        )
        .collect(),
    );
    expect(closedCycles).toHaveLength(1); // still just the one reconstructed
    const payments = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(payments.filter((tx) => tx.source === "auto")).toHaveLength(1);
    void checkingId;
    void categoryId;
  });

  it("does not reset an open cycle that is not yet due", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);

    const openCycleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId: creditId,
        categoryId,
        name: "Cycle future",
        amount: 10,
        kind: "billing_cycle",
        frequency: "monthly",
        dayOfMonth: CONFIG.paymentDay,
        hour: 4,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
        cycleStatus: "open",
        cycleStartDayKey: "2098-12-26",
        cycleEndDayKey: "2099-01-26",
        closingTime: CONFIG.closingTime,
        timezone: CONFIG.timezone,
        cycleLocale: "es",
        creditAccountId: creditId,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId });

    expect(result.status).toBe("current");
    if (result.status !== "current") return;
    expect(result.cycleId).toBe(openCycleId);

    // No payment was created and the cycle is still open.
    const cycle = await t.run(async (ctx) => ctx.db.get("finance_recurring", openCycleId));
    expect(cycle?.cycleStatus).toBe("open");
    const payments = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(payments.filter((tx) => tx.source === "auto")).toHaveLength(0);
  });

  it("rejects a non-owner and reports non-credit accounts", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);
    const otherUserId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    // Non-owner → no_access.
    const err = await t
      .withIdentity({ subject: otherUserId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: creditId })
      .then(
        () => null,
        (e: unknown) => e as { data?: unknown },
      );
    expect(err?.data).toMatchObject({ code: "no_access" });

    // Non-credit account → status not_credit.
    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.cycleRepair.repairBillingCycle, { accountId: checkingId });
    expect(result.status).toBe("not_credit");
  });
});

describe("ensureCreditCardCycle (sync-path helper)", () => {
  it("is idempotent when called directly with an already-open cycle", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    // A credit account pushed through sync has no transactions yet: the
    // helper must open the current cycle without reconstructing anything.
    const result = await t.run(async (ctx) => {
      const account = await ctx.db.get("finance_accounts", creditId);
      if (!account) throw new Error("missing account");
      return await ensureCreditCardCycle(ctx, account, "es");
    });
    expect(result.status).toBe("opened");

    const second = await t.run(async (ctx) => {
      const account = await ctx.db.get("finance_accounts", creditId);
      if (!account) throw new Error("missing account");
      return await ensureCreditCardCycle(ctx, account, "es");
    });
    expect(second.status).toBe("current");

    const cycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
          q.eq("creditAccountId", creditId),
        )
        .collect(),
    );
    expect(cycles).toHaveLength(1);
    void userId;
  });
});
