/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import schema from "../schema";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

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
    categoryId: Id<"finance_categories">;
    creditId: Id<"finance_accounts">;
    cycleStatus: "open" | "pending_payment" | "closed" | "reopened";
    cycleStartDayKey: string;
    cycleEndDayKey: string;
    amount: number;
    creditAccountId?: Id<"finance_accounts">;
  },
): Promise<Id<"finance_recurring">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.creditId,
      categoryId: args.categoryId,
      name: "Cycle",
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
      creditAccountId: args.creditAccountId ?? args.creditId,
    }),
  );
}

describe("cycle close — two-rows-never-one invariant", () => {
  it("0 → 1 → 2 rows: open + close produces a new open row alongside the frozen closed one", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);

    // Insert an open cycle directly (the openBillingCycle helper is
    // tested in isolation by the round-trip tests below).
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });

    const before = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    expect(before.filter((r) => r.creditAccountId === creditId)).toHaveLength(1);

    // Close the cycle directly.
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      });
    });

    const after = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const myCycles = after.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(2);

    // The closed cycle is frozen with the original amount.
    const closed = myCycles.find((r) => r._id === openCycle);
    expect(closed?.cycleStatus).toBe("closed");
    expect(closed?.amount).toBe(200);
    expect(closed?._id).toBe(openCycle);

    // The new open cycle starts at 0 with the next range.
    const newOpen = myCycles.find((r) => r._id !== openCycle);
    expect(newOpen?.cycleStatus).toBe("open");
    expect(newOpen?.amount).toBe(0);
    expect(newOpen?.cycleStartDayKey).toBe("2024-02-26");
    expect(newOpen?.cycleEndDayKey).toBe("2024-03-26");
  });

  it("closing a cycle twice is a no-op (idempotency)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });

    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      });
    });
    const after1 = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const my1 = after1.filter((r) => r.creditAccountId === creditId);
    expect(my1).toHaveLength(2);

    // Second close: should be a no-op (cycle is already "closed",
    // so closeBillingCycle bails early).
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      }));
    expect(result).toMatchObject({ skipped: true, reason: "not_closeable" });

    const after2 = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const my2 = after2.filter((r) => r.creditAccountId === creditId);
    expect(my2).toHaveLength(2); // no extra row
  });
});

describe("cycle close — Point 3 linkage (recurringId on the auto-gen payment tx)", () => {
  it("the auto-generated payment tx has recurringId = closedCycle._id and excludeFromBudget = true", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });

    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      });
    });

    const paymentTx = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", openCycle).eq("dayKey", "2024-02-26"))
        .first());
    expect(paymentTx).not.toBeNull();
    expect(paymentTx?.recurringId).toBe(openCycle);
    expect(paymentTx?.excludeFromBudget).toBe(true);
    expect(paymentTx?.accountId).toBe(checkingId);
    expect(paymentTx?.amount).toBe(200);
  });

  it("the auto-generated category is created with the localized name (es)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });

    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      });
    });

    const paymentTx = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", openCycle).eq("dayKey", "2024-02-26"))
        .first());
    const category = await t.run(async (ctx) => ctx.db.get("finance_categories", paymentTx!.categoryId!));
    expect(category?.name).toBe("Pago Tarjeta de Crédito Visa Oro");
  });

  it("a second close of the same credit card reuses the same category (idempotent by name)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle1 = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle1,
      });
    });
    // Find the new open cycle.
    const all1 = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const newOpen = all1.find((r) => r.creditAccountId === creditId && r.cycleStatus === "open");
    expect(newOpen).toBeDefined();

    // Close again.
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: newOpen!._id,
      });
    });
    const paymentTx2 = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", newOpen!._id).eq("dayKey", newOpen!.cycleEndDayKey!))
        .first());
    // Both payment txs share the same categoryId (the "Pago Tarjeta..."
    // category was created once, then reused).
    const paymentTx1 = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", openCycle1).eq("dayKey", "2024-02-26"))
        .first());
    expect(paymentTx1?.categoryId).toBe(paymentTx2?.categoryId);
  });
});

// ── Phase C: new transitions and polymorphic dispatch ─────────────────────

describe("resetAndOpenNext (Phase C transition: open → pending_payment + open next)", () => {
  it("transitions an open cycle to pending_payment, opens the next cycle, and updates the new cycle's boundaries", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.resetAndOpenNext, {
        recurringId: openCycle,
      }));

    expect(result).toMatchObject({ ok: true });
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(2);
    // The original cycle is now pending_payment.
    const oldCycle = myCycles.find((r) => r._id === openCycle);
    expect(oldCycle?.cycleStatus).toBe("pending_payment");
    // A new "open" cycle exists with the next range.
    const newCycle = myCycles.find((r) => r._id !== openCycle);
    expect(newCycle?.cycleStatus).toBe("open");
    expect(newCycle?.amount).toBe(0);
    expect(newCycle?.cycleStartDayKey).toBe("2024-02-26");
    expect(newCycle?.cycleEndDayKey).toBe("2024-03-26");
  });

  it("is a no-op on a non-open cycle (skipped: not_open)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const closedCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "closed",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.resetAndOpenNext, {
        recurringId: closedCycle,
      }));
    expect(result).toMatchObject({ skipped: true, reason: "not_open" });
  });

  it("handles a deleted credit account by marking pending_payment without opening the next cycle", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId, checkingId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    // Soft-delete the credit account before the reset fires.
    await t.run(async (ctx) =>
      ctx.db.patch(creditId, { isDeleted: true }));
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.resetAndOpenNext, {
        recurringId: openCycle,
      }));
    expect(result).toMatchObject({ skipped: true, reason: "credit_account_deleted" });
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    // Only the original cycle (now pending_payment); no new open cycle.
    expect(myCycles).toHaveLength(1);
    expect(myCycles[0]?.cycleStatus).toBe("pending_payment");
  });
});

describe("closePendingCycle (Phase C transition: pending_payment → closed + payment tx)", () => {
  it("transitions a pending_payment cycle to closed and creates the auto-gen payment tx", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId, checkingId } = await setup(t);
    const pendingCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 150,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closePendingCycle, {
        recurringId: pendingCycle,
      }));

    expect(result).toMatchObject({ ok: true, paymentAmount: 150 });
    const all = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(1);
    expect(myCycles[0]?.cycleStatus).toBe("closed");
    expect(myCycles[0]?.amount).toBe(150); // frozen

    const paymentTx = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", pendingCycle).eq("dayKey", "2024-02-26"))
        .first());
    expect(paymentTx).not.toBeNull();
    expect(paymentTx?.accountId).toBe(checkingId);
    expect(paymentTx?.amount).toBe(150);
    expect(paymentTx?.excludeFromBudget).toBe(true);
  });

  it("does NOT open a next cycle (the reset already did)", async () => {
    // Critical invariant: the close is the second of two events
    // in the cycle's life. The reset already opened the next
    // cycle. A close that also opened a next cycle would create
    // two extra rows per cycle.
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const pendingCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 150,
    });
    await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closePendingCycle, {
        recurringId: pendingCycle,
      }));
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(1); // only the original, now closed
  });

  it("bails on a non-pending_payment cycle (skipped: not_pending_payment)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closePendingCycle, {
        recurringId: openCycle,
      }));
    expect(result).toMatchObject({ skipped: true, reason: "not_pending_payment" });
  });
});

describe("closeBillingCycle (Phase C polymorphic dispatch)", () => {
  it("'open' cycle: runs the legacy path (create payment + open next)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: openCycle,
      }));
    expect(result).toMatchObject({ ok: true, path: "legacy_open", paymentAmount: 200 });
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(2);
  });

  it("'pending_payment' cycle: delegates to closePendingCycle (no next-cycle open)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const pendingCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 150,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: pendingCycle,
      }));
    expect(result).toMatchObject({ ok: true, paymentAmount: 150 });
    // The polymorphic close does NOT open a next cycle when
    // delegating to closePendingCycle.
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    expect(myCycles).toHaveLength(1);
  });

  it("'closed' cycle: bails (skipped: not_closeable)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const closedCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "closed",
      cycleStartDayKey: "2024-01-26",
      cycleEndDayKey: "2024-02-26",
      amount: 200,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
        recurringId: closedCycle,
      }));
    expect(result).toMatchObject({ skipped: true, reason: "not_closeable" });
  });
});

describe("closeAllOverdueCycles (Phase C safety net: both transitions)", () => {
  it("resets an overdue open cycle (resetAtMs + 5min in the past)", async () => {
    // We can't easily mock Date.now() in convex-test, so we
    // directly construct a cycle whose resetAtMs is provably in
    // the past by using a cycleEndDayKey in the past.
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2020-01-26",
      cycleEndDayKey: "2020-02-26", // resetAtMs is way in the past
      amount: 200,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeAllOverdueCycles, {}));

    expect(result.processed).toBeGreaterThanOrEqual(1);
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    const myCycles = all.filter((r) => r.creditAccountId === creditId);
    // Old cycle is now pending_payment; new open cycle exists.
    expect(myCycles.find((r) => r._id === openCycle)?.cycleStatus).toBe("pending_payment");
    expect(myCycles.find((r) => r._id !== openCycle)?.cycleStatus).toBe("open");
  });

  it("closes an overdue pending_payment cycle (paymentAtMs + 5min in the past)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId, checkingId } = await setup(t);
    const pendingCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "pending_payment",
      cycleStartDayKey: "2020-01-26",
      cycleEndDayKey: "2020-02-26", // paymentAtMs in 2020-02-29 → past
      amount: 175,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeAllOverdueCycles, {}));

    expect(result.processed).toBeGreaterThanOrEqual(1);
    const all = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    expect(all.find((r) => r._id === pendingCycle)?.cycleStatus).toBe("closed");
    const paymentTx = await t.run(async (ctx) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", pendingCycle).eq("dayKey", "2020-02-26"))
        .first());
    expect(paymentTx).not.toBeNull();
    expect(paymentTx?.accountId).toBe(checkingId);
  });

  it("does not touch a not-yet-overdue cycle (resetAtMs in the future)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, creditId } = await setup(t);
    const openCycle = await insertCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStatus: "open",
      cycleStartDayKey: "2099-01-26",
      cycleEndDayKey: "2099-02-26", // resetAtMs is way in the future
      amount: 200,
    });
    const result = await t.run(async (ctx) =>
      ctx.runMutation(internal.finance.cycleClose.closeAllOverdueCycles, {}));
    expect(result.processed).toBe(0);
    const all = await t.run(async (ctx) => ctx.db.query("finance_recurring").collect());
    expect(all.find((r) => r._id === openCycle)?.cycleStatus).toBe("open");
  });
});
