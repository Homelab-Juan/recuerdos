// Integration test for the `transactionTime` field on the
// finance_transactions write surface. Pins down:
//
//   1. createTransaction accepts and persists transactionTime
//   2. createTransaction rejects an invalid HH:mm
//   3. updateTransaction accepts a new transactionTime
//   4. updateTransaction with `null` clears the field
//   5. updateTransaction with `undefined` leaves the field untouched
//   6. The auto-generated credit-card payment in closeBillingCycle
//      does NOT set transactionTime (per the explicit decision that
//      the field is user-entered, not system-derived; do not
//      conflate with closingTime/closeAtMs).

/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { openBillingCycle } from "../finance/cycleOpen";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// Reuse the same `any` cast pattern as cycleAccumulation.test.ts:
// the runtime `api` is a Proxy but the strict FilterApi type fights
// with convex-test's `.mutation()` parameter type. See the comment
// in cycleAccumulation.test.ts for the full explanation.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyApi = internal as any;
const txApi = anyApi["finance/transactions"];
const cycleCloseApi = anyApi.finance.cycleClose;

async function setup(t: ReturnType<typeof convexTest>): Promise<{
  userId: Id<"users">;
  categoryId: Id<"finance_categories">;
  checkingId: Id<"finance_accounts">;
  creditId: Id<"finance_accounts">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // openBillingCycle requires the user to have at least one
  // category (it auto-attaches the auto-generated payment tx to a
  // category from a small pool). Create one for the few tests that
  // exercise the cycle close path.
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Credit card payment",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const checkingId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Main checking",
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
      name: "My card",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      parentAccountId: checkingId,
      resetDay: 26,
      paymentDay: 0,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, categoryId, checkingId, creditId };
}

describe("finance_transactions.transactionTime", () => {
  it("createTransaction accepts and persists a valid HH:mm", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 12.5,
        kind: "expense",
        transactionTime: "09:30",
      });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBe("09:30");
  });

  it("createTransaction leaves transactionTime undefined when omitted", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
      });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBeUndefined();
  });

  it("createTransaction rejects an invalid HH:mm", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(txApi.createTransaction, {
          dayKey: "2026-06-24",
          accountId: checkingId,
          amount: 5,
          kind: "expense",
          transactionTime: "9:30", // missing leading zero
        }),
    ).rejects.toThrow(/HH:mm/);
  });

  it("createTransaction rejects an out-of-range HH:mm", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(txApi.createTransaction, {
          dayKey: "2026-06-24",
          accountId: checkingId,
          amount: 5,
          kind: "expense",
          transactionTime: "24:00", // hour 24 invalid
        }),
    ).rejects.toThrow(/HH:mm/);
  });

  it("updateTransaction sets a new transactionTime", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
        transactionTime: "09:00",
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(txApi.updateTransaction, {
        transactionId: id,
        transactionTime: "17:45",
      });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBe("17:45");
  });

  it("updateTransaction with `null` clears the field", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
        transactionTime: "09:00",
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(txApi.updateTransaction, {
        transactionId: id,
        transactionTime: null,
      });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBeUndefined();
  });

  it("updateTransaction with `undefined` (omitted) leaves the field untouched", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
        transactionTime: "09:00",
      });

    // No transactionTime in the update payload at all.
    await t
      .withIdentity({ subject: userId })
      .mutation(txApi.updateTransaction, {
        transactionId: id,
        amount: 6, // change something else to ensure the patch fires
      });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBe("09:00");
    expect(after?.amount).toBe(6);
  });

  it("updateTransaction rejects an invalid HH:mm", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
      });

    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(txApi.updateTransaction, {
          transactionId: id,
          transactionTime: "13:60",
        }),
    ).rejects.toThrow(/HH:mm/);

    // Original field is still undefined (the bad value was rejected
    // before the patch).
    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.transactionTime).toBeUndefined();
  });

  it("softDeleteTransaction does not require or read transactionTime", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2026-06-24",
        accountId: checkingId,
        amount: 5,
        kind: "expense",
        transactionTime: "09:00",
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(txApi.softDeleteTransaction, { transactionId: id });

    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(after?.deletedAt).toBeGreaterThan(0);
    // Time is preserved on the soft-deleted row (the row is hidden by
    // deletedAt filters, not erased).
    expect(after?.transactionTime).toBe("09:00");
  });

  it("closePendingCycle does NOT set transactionTime on the auto-generated payment", async () => {
    // The user explicitly called this out: the auto-generated
    // credit-card payment in the checking account represents
    // "the cron fired at this instant", not a user-entered time of
    // day. Populating it with the cycle's closingTime would conflate
    // two distinct concepts (closingTime governs WHEN a cycle closes;
    // transactionTime is user-entered metadata about a specific tx).
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    // Open a cycle, then reset it to pending_payment, then close.
    await t.run(async (ctx) => {
      const account = await ctx.db.get("finance_accounts", creditId);
      if (!account) throw new Error("account missing");
      await openBillingCycle(ctx, account, { locale: "es" });
    });

    // Find the open cycle.
    const cycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"),
        )
        .collect(),
    );
    expect(cycles.length).toBe(1);
    const openCycle = cycles[0];
    if (!openCycle) throw new Error("open cycle missing");

    // Reset → pending_payment, then close.
    await t.run(async (ctx) => {
      await ctx.runMutation(cycleCloseApi.resetAndOpenNext, { recurringId: openCycle._id });
    });
    const pendingCycle = await t.run(async (ctx) => {
      const r = await ctx.db.get("finance_recurring", openCycle._id);
      return r;
    });
    if (!pendingCycle) throw new Error("pending cycle missing");
    expect(pendingCycle.cycleStatus).toBe("pending_payment");

    await t.run(async (ctx) => {
      await ctx.runMutation(cycleCloseApi.closePendingCycle, { recurringId: pendingCycle._id });
    });

    // Find the auto-generated payment transaction in checking.
    const payments = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_user_account_time", (q) =>
          q.eq("userId", userId).eq("accountId", checkingId),
        )
        .collect(),
    );
    const payment = payments.find(
      (tx) => tx.kind === "expense" && tx.recurringId === pendingCycle._id,
    );
    expect(payment).toBeDefined();
    // The point of this test: transactionTime is NOT set.
    expect(payment?.transactionTime).toBeUndefined();
  });
});
