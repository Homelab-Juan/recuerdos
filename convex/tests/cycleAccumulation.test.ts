/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

// The runtime `api` is `anyApi` from `convex/server` (a Proxy that
// accepts any property access), but the generated TS type is
// `FilterApi<typeof fullApi, ...>` which narrows index access in a
// way that fights with convex-test's `.mutation()` parameter type
// (`FunctionReference<"mutation", any>`). One cast at the top of
// the file is the smallest change that keeps the strict `tsc`
// (project + `npx convex codegen`) happy without affecting runtime
// behavior. The cast only suppresses type narrowing; the Proxy is
// already in place at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyApi = api as any;

// Convenient shortcuts for the two re-export paths the test uses.
// The dot-notation form (`anyApi.finance.createTransaction.`) and
// the bracket form (`anyApi["finance/transactions"]`) both resolve
// to the same function reference at runtime (the Proxy makes them
// equivalent); the bracket form is used everywhere in this file.
const txApi = anyApi["finance/transactions"];

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function setup(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
  categoryId: Id<"finance_categories">;
  checkingId: Id<"finance_accounts">;
  creditId: Id<"finance_accounts">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Groceries",
      isDeleted: false,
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
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const creditId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Visa Oro",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
      parentAccountId: checkingId,
      paymentDay: 0,
      resetDay: 26,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
    }),
  );
  return { userId, categoryId, checkingId, creditId };
}

async function insertCycle(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    creditId: Id<"finance_accounts">;
    checkingId: Id<"finance_accounts">;
    cycleStatus: "open" | "pending_payment" | "closed" | "reopened";
    cycleStartDayKey: string;
    cycleEndDayKey: string;
    amount: number;
  },
): Promise<Id<"finance_recurring">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.checkingId,
      categoryId: (await ctx.db.query("finance_categories").first())!._id,
      name: "Cycle " + args.cycleStartDayKey,
      amount: args.amount,
      kind: "billing_cycle",
      frequency: "monthly",
      dayOfMonth: 26,
      hour: 0,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
      cycleStatus: args.cycleStatus,
      cycleStartDayKey: args.cycleStartDayKey,
      cycleEndDayKey: args.cycleEndDayKey,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      cycleLocale: "es",
      creditAccountId: args.creditId,
    }),
  );
}

async function getCycle(
  t: ReturnType<typeof convexTest>,
  id: Id<"finance_recurring">,
) {
  return await t.run(async (ctx) => ctx.db.get("finance_recurring", id));
}

describe("cycle accumulation — live hook on createTransaction", () => {
  it("Branch (a): a transaction in the current open cycle increments its amount", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    const openCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId, // unused for open cycles
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 0,
    });

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-02-05",
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });

    const after = await getCycle(t, openCycle);
    expect(after?.amount).toBe(50);
    expect(after?.cycleStatus).toBe("open");
  });

  it("Branch (a) (self-heal): a previously-unattributed tx in the current cycle clears the flag", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 0,
    });

    // First, create a tx with a future dayKey so it gets flagged.
    const { id: futureId } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2099-03-15",
        accountId: creditId,
        amount: 10,
        kind: "expense",
      });
    const before = await t.run(async (ctx) => ctx.db.get("finance_transactions", futureId));
    expect(before?.cycleAttributionStatus).toBe("unattributed");

    // Now move the tx into a known cycle range.
    await t.withIdentity({ subject: userId }).mutation(txApi.updateTransaction, {
      transactionId: futureId,
      dayKey: "2024-02-05",
    });
    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", futureId));
    expect(after?.cycleAttributionStatus).toBeUndefined();
  });

  it("Branch (b): a late transaction reopens a closed cycle and patches its payment tx", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    // Closed cycle in the past.
    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    // The auto-generated payment tx for that cycle, in the checking account.
    const paymentTxId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 200,
        kind: "expense",
        dayKey: "2024-01-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: closedCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // The genuinely current open cycle (later).
    const currentCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 30,
    });

    // Create a late tx whose dayKey is inside the closed cycle's range.
    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-01-15",
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });

    // Closed cycle was reopened, patched, and closed back.
    const closedAfter = await getCycle(t, closedCycle);
    expect(closedAfter?.amount).toBe(250);
    expect(closedAfter?.cycleStatus).toBe("closed");
    expect(closedAfter?._id).toBe(closedCycle);

    // Payment tx patched in place (same _id, same recurringId).
    const paymentAfter = await t.run(async (ctx) => ctx.db.get("finance_transactions", paymentTxId));
    expect(paymentAfter?._id).toBe(paymentTxId);
    expect(paymentAfter?.recurringId).toBe(closedCycle);
    expect(paymentAfter?.amount).toBe(250);

    // The current open cycle was NOT touched.
    const currentAfter = await getCycle(t, currentCycle);
    expect(currentAfter?.amount).toBe(30);
    expect(currentAfter?.cycleStatus).toBe("open");
  });

  it("Branch (b) (self-heal): a previously-unattributed tx moved into a closed cycle's range clears the flag", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 200,
        kind: "expense",
        dayKey: "2024-01-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: closedCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Create a future-dated tx to get it flagged.
    const { id: txId } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2099-03-15",
        accountId: creditId,
        amount: 10,
        kind: "expense",
      });
    const flagged = await t.run(async (ctx) => ctx.db.get("finance_transactions", txId));
    expect(flagged?.cycleAttributionStatus).toBe("unattributed");

    // Move into the closed cycle.
    await t.withIdentity({ subject: userId }).mutation(txApi.updateTransaction, {
      transactionId: txId,
      dayKey: "2024-01-10",
    });
    const cleared = await t.run(async (ctx) => ctx.db.get("finance_transactions", txId));
    expect(cleared?.cycleAttributionStatus).toBeUndefined();
  });

  it("Branch (c): a transaction with a future dayKey is flagged unattributed", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 0,
    });

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2099-03-15",
        accountId: creditId,
        amount: 10,
        kind: "expense",
      });
    const tx = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(tx?.cycleAttributionStatus).toBe("unattributed");
  });

  it("Branch (c): a transaction with a distant-past dayKey is flagged unattributed", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 0,
    });

    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "1999-12-15",
        accountId: creditId,
        amount: 10,
        kind: "expense",
      });
    const tx = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(tx?.cycleAttributionStatus).toBe("unattributed");
  });

  it("a non-credit-card tx is not flagged unattributed", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const { id } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2099-03-15",
        accountId: checkingId,
        amount: 10,
        kind: "expense",
      });
    const tx = await t.run(async (ctx) => ctx.db.get("finance_transactions", id));
    expect(tx?.cycleAttributionStatus).toBeUndefined();
  });

  it("a non-expense transaction in a closed cycle does not reopen it", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);
    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-01-15",
      accountId: creditId,
      amount: 50,
      kind: "income",
    });

    const after = await getCycle(t, closedCycle);
    expect(after?.amount).toBe(200);
    expect(after?.cycleStatus).toBe("closed");
  });
});

describe("cycle accumulation — reversals (update + soft-delete)", () => {
  it("soft-deleting a late transaction reverses both the cycle amount and the payment tx", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    const paymentTxId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 200,
        kind: "expense",
        dayKey: "2024-01-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: closedCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 30,
    });

    // Create the late tx.
    const { id: lateId } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2024-01-15",
        accountId: creditId,
        amount: 50,
        kind: "expense",
      });
    // Now soft-delete it.
    await t.withIdentity({ subject: userId }).mutation(txApi.softDeleteTransaction, {
      transactionId: lateId,
    });

    const closedAfter = await getCycle(t, closedCycle);
    expect(closedAfter?.amount).toBe(200);
    const paymentAfter = await t.run(async (ctx) => ctx.db.get("finance_transactions", paymentTxId));
    expect(paymentAfter?.amount).toBe(200);
  });

  it("updating the amount of a late transaction reverses the old amount and applies the new", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 200,
        kind: "expense",
        dayKey: "2024-01-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: closedCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const currentCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 30,
    });

    const { id: lateId } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2024-01-15",
        accountId: creditId,
        amount: 50,
        kind: "expense",
      });
    await t.withIdentity({ subject: userId }).mutation(txApi.updateTransaction, {
      transactionId: lateId,
      amount: 80,
    });

    const closedAfter = await getCycle(t, closedCycle);
    expect(closedAfter?.amount).toBe(280); // 200 (original) + 80 (new amount)
    const currentAfter = await getCycle(t, currentCycle);
    expect(currentAfter?.amount).toBe(30);
  });

  it("a reopened cycle's payment tx is not double-patched by subsequent reopens", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    const paymentTxId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 200,
        kind: "expense",
        dayKey: "2024-01-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: closedCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-01-10",
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });
    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-01-20",
      accountId: creditId,
      amount: 20,
      kind: "expense",
    });

    const closedAfter = await getCycle(t, closedCycle);
    expect(closedAfter?.amount).toBe(270);
    const paymentAfter = await t.run(async (ctx) => ctx.db.get("finance_transactions", paymentTxId));
    expect(paymentAfter?.amount).toBe(270);
    expect(paymentAfter?._id).toBe(paymentTxId);
  });

  it("Branch (b) limitation: if the auto-generated payment tx was soft-deleted, the cycle is patched but the payment is not", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const closedCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "closed",
      cycleStartDayKey: "2023-12-26",
      cycleEndDayKey: "2024-01-26",
      amount: 200,
    });
    // No payment tx — simulating a user who soft-deleted it.

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-01-15",
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });

    const closedAfter = await getCycle(t, closedCycle);
    expect(closedAfter?.amount).toBe(250);
    const paymentTx = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", closedCycle).eq("dayKey", "2024-01-26"))
        .first());
    expect(paymentTx).toBeNull();
  });
});

// ── Phase D: Branch (b') for late txs in pending_payment cycles ───────────
//
// In the new lifecycle, a cycle transitions to "pending_payment" at
// resetAtMs (frozen for accumulation, awaiting paymentAtMs). A late
// transaction whose dayKey falls in this cycle's range needs to:
//   1. Patch the cycle's amount in place. The close (when it fires
//      at paymentAtMs) reads this amount to create the payment tx.
//   2. Defensively look up the auto-gen payment tx. If it already
//      exists (admin tool, deploy jitter, future code path), patch
//      its amount too.

describe("cycle accumulation — Branch (b') for pending_payment cycles", () => {
  it("patches the cycle's amount in place (normal case: no payment tx exists yet)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    const pendingCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 100,
    });

    // The new open cycle is already accumulating (the reset
    // opened it before we got here). The late tx falls in the
    // pending_payment cycle's range, so it should NOT touch
    // the new open cycle.
    await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-02-26",
      cycleEndDayKey: "2024-03-26",
      amount: 30,
    });

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-02-05",
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });

    // Pending cycle's amount increased. It stays in
    // "pending_payment" (no "reopened" transient).
    const pendingAfter = await getCycle(t, pendingCycle);
    expect(pendingAfter?.amount).toBe(150);
    expect(pendingAfter?.cycleStatus).toBe("pending_payment");

    // The currently-open cycle is untouched (the dayKey is in
    // the pending cycle's range, not the new open cycle's range).
    const allCycles = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const openAfter = allCycles.find(
      (r) => r.creditAccountId === creditId && r.cycleStatus === "open",
    );
    expect(openAfter?.amount).toBe(30);
  });

  it("defensively patches the auto-gen payment tx if it already exists", async () => {
    // This is the "edge case" the user called out: the payment
    // tx may already exist while the cycle is still in
    // pending_payment (admin tool, deploy jitter, future code
    // path). Both must be updated.
    const t = convexTest({ schema, modules });
    const { userId, checkingId, creditId } = await setup(t);

    const pendingCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 100,
    });

    // Pre-existing payment tx in checking account (e.g. cron
    // safety net already ran, or admin tool created it).
    const paymentTxId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId: checkingId,
        amount: 100,
        kind: "expense",
        dayKey: "2024-02-26",
        occurredAt: 0,
        source: "auto",
        excludeFromBudget: true,
        recurringId: pendingCycle,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-02-10",
      accountId: creditId,
      amount: 25,
      kind: "expense",
    });

    // Both cycle AND payment tx are patched in place.
    const pendingAfter = await getCycle(t, pendingCycle);
    expect(pendingAfter?.amount).toBe(125);
    expect(pendingAfter?.cycleStatus).toBe("pending_payment");

    const paymentAfter = await t.run(async (ctx) =>
      ctx.db.get("finance_transactions", paymentTxId));
    expect(paymentAfter?._id).toBe(paymentTxId);
    expect(paymentAfter?.recurringId).toBe(pendingCycle);
    expect(paymentAfter?.amount).toBe(125);
  });

  it("clears the cycleAttributionStatus flag when a tx moves into a pending_payment cycle's range", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    const pendingCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 100,
    });
    await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-02-26",
      cycleEndDayKey: "2024-03-26",
      amount: 0,
    });

    // Create a tx with a future dayKey so it gets flagged.
    const { id: futureId } = await t
      .withIdentity({ subject: userId })
      .mutation(txApi.createTransaction, {
        dayKey: "2099-03-15",
        accountId: creditId,
        amount: 10,
        kind: "expense",
      });
    const before = await t.run(async (ctx) => ctx.db.get("finance_transactions", futureId));
    expect(before?.cycleAttributionStatus).toBe("unattributed");

    // Move the tx into the pending_payment cycle's range.
    await t.withIdentity({ subject: userId }).mutation(txApi.updateTransaction, {
      transactionId: futureId,
      dayKey: "2024-02-05",
    });
    const after = await t.run(async (ctx) => ctx.db.get("finance_transactions", futureId));
    expect(after?.cycleAttributionStatus).toBeUndefined();

    // The pending_payment cycle's amount was patched.
    const pendingAfter = await getCycle(t, pendingCycle);
    expect(pendingAfter?.amount).toBe(110);
  });

  it("Branch (a) is selected for an open cycle even if a pending_payment cycle also exists", async () => {
    // Regression for the "filter on literal 'open'" dispatch
    // contract: a tx in the open cycle's range goes to Branch
    // (a), not Branch (b').
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setup(t);

    const pendingCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 100,
    });
    const openCycle = await insertCycle(t, {
      userId,
      creditId,
      checkingId: creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-02-26",
      cycleEndDayKey: "2024-03-26",
      amount: 0,
    });

    await t.withIdentity({ subject: userId }).mutation(txApi.createTransaction, {
      dayKey: "2024-02-29", // inside the open cycle's range
      accountId: creditId,
      amount: 50,
      kind: "expense",
    });

    const openAfter = await getCycle(t, openCycle);
    expect(openAfter?.amount).toBe(50);
    const pendingAfter = await getCycle(t, pendingCycle);
    expect(pendingAfter?.amount).toBe(100); // untouched
  });
});
