// Tests for the Phase F migration: migrateOpenCyclesToTwoInstantModel
// (convex/finance/migrations/twoInstantModel.ts). The migration
// is idempotent and safe to run multiple times.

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyApi = internal as any;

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
      name: "Otros",
      isSystem: true,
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
      name: "Visa",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      parentAccountId: checkingId,
      paymentDay: 0,
      resetDay: 26,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, categoryId, checkingId, creditId };
}

async function insertOpenCycle(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    categoryId: Id<"finance_categories">;
    creditId: Id<"finance_accounts">;
    cycleStartDayKey: string;
    cycleEndDayKey: string;
    amount: number;
  },
): Promise<Id<"finance_recurring">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.creditId,
      categoryId: args.categoryId,
      name: `Cycle ${args.cycleStartDayKey} → ${args.cycleEndDayKey}`,
      amount: args.amount,
      kind: "billing_cycle",
      frequency: "monthly",
      dayOfMonth: 0, // paymentDay
      hour: 0,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
      cycleStatus: "open",
      cycleStartDayKey: args.cycleStartDayKey,
      cycleEndDayKey: args.cycleEndDayKey,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      cycleLocale: "es",
      creditAccountId: args.creditId,
    }),
  );
}

describe("migrateOpenCyclesToTwoInstantModel (Phase F)", () => {
  it("schedules a reset for an open cycle whose resetAtMs is in the future", async () => {
    const t = convexTest({ schema, modules: modules });
    const { userId, categoryId, creditId } = await setup(t);
    // resetDay=26 in a future month → resetAtMs is in the future.
    await insertOpenCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStartDayKey: "2099-01-26",
      cycleEndDayKey: "2099-02-26",
      amount: 100,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));

    expect(result.totalOpenSeen).toBe(1);
    expect(result.resetScheduled).toBe(1);
    expect(result.resetRunInline).toBe(0);
    expect(result.skipped).toBe(0);

    // The cycle is still in "open" status (the reset hasn't fired
    // yet — it's scheduled for the future).
    const all = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    expect(all.find((r) => r.cycleStatus === "open")?._id).toBeDefined();
    expect(all.find((r) => r.cycleStatus === "pending_payment")).toBeUndefined();
  });

  it("runs the reset inline for an open cycle whose resetAtMs is in the past", async () => {
    const t = convexTest({ schema, modules: modules });
    const { userId, categoryId, creditId } = await setup(t);
    // resetDay=26 in 2020 → resetAtMs (2020-02-26 00:00 Madrid) is
    // way in the past.
    await insertOpenCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStartDayKey: "2020-01-26",
      cycleEndDayKey: "2020-02-26",
      amount: 200,
    });

    const result = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));

    expect(result.totalOpenSeen).toBe(1);
    expect(result.resetScheduled).toBe(0);
    expect(result.resetRunInline).toBe(1);
    expect(result.skipped).toBe(0);

    // The original cycle is now pending_payment; a new open cycle
    // exists. The reset ran inline.
    const all = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const pending = all.filter((r) => r.cycleStatus === "pending_payment");
    const opens = all.filter((r) => r.cycleStatus === "open");
    expect(pending).toHaveLength(1);
    expect(opens).toHaveLength(1);
    expect(opens[0]?.cycleStartDayKey).toBe("2020-02-26");
    expect(opens[0]?.cycleEndDayKey).toBe("2020-03-26");
  });

  it("is idempotent: a second run does not affect the already-migrated rows", async () => {
    // Idempotency contract: a second run does not affect
    // cycles that are NOT in 'open' status. A second run
    // MAY process new open cycles that were created by the
    // first run's reset (because those new open cycles are
    // themselves subject to the migration). The migration
    // walks by `cycleStatus === "open"`, so it's safe to
    // re-run; each run only touches the rows that need
    // touching.
    //
    // To prove this: use a past-dated cycle so the first run
    // transitions it to pending_payment inline. The second run
    // should not touch the pending_payment row.
    const t = convexTest({ schema, modules: modules });
    const { userId, categoryId, creditId } = await setup(t);
    const originalCycle = await insertOpenCycle(t, {
      userId,
      categoryId,
      creditId,
      cycleStartDayKey: "2020-01-26",
      cycleEndDayKey: "2020-02-26",
      amount: 100,
    });

    // First run: resets the original cycle inline.
    const first = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));
    expect(first.resetRunInline).toBe(1);

    // The original cycle is now pending_payment.
    const allAfterFirst = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const originalAfter = allAfterFirst.find((r) => r._id === originalCycle);
    expect(originalAfter?.cycleStatus).toBe("pending_payment");

    // Second run: the original is still pending_payment
    // (untouched). Other cycles may exist (the new open
    // cycle from the reset), but the migration only
    // processes rows in 'open' status.
    const second = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));

    // The original is still pending_payment — the migration
    // did not touch it.
    const allAfterSecond = await t.run(async (ctx) =>
      ctx.db.query("finance_recurring").collect());
    const originalAfterSecond = allAfterSecond.find((r) => r._id === originalCycle);
    expect(originalAfterSecond?.cycleStatus).toBe("pending_payment");
    expect(originalAfterSecond?.amount).toBe(100); // frozen
  });

  it("skips non-billing_cycle rows (defensive)", async () => {
    const t = convexTest({ schema, modules: modules });
    const { userId, categoryId, creditId } = await setup(t);
    // A non-billing_cycle row that happens to have a row in the
    // finance_recurring table.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId: creditId,
        categoryId,
        name: "Rent",
        amount: 800,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
        // No cycleStatus (it's not a billing_cycle row).
      }),
    );
    const result = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));
    expect(result.totalOpenSeen).toBe(0);
    expect(result.skipped).toBe(0);
  });

  it("skips open billing_cycle rows missing the snapshot fields (defensive)", async () => {
    const t = convexTest({ schema, modules: modules });
    const { userId, categoryId, creditId } = await setup(t);
    // Hand-inserted row missing closingTime/timezone — a malformed
    // legacy row.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId: creditId,
        categoryId,
        name: "Cycle",
        amount: 50,
        kind: "billing_cycle",
        frequency: "monthly",
        dayOfMonth: 26,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
        cycleStatus: "open",
        cycleStartDayKey: "2024-01-26",
        cycleEndDayKey: "2024-02-26",
        // closingTime and timezone missing
        creditAccountId: creditId,
      }),
    );
    const result = await t.run(async (ctx) =>
      ctx.runMutation(
        anyApi["finance/migrations/twoInstantModel"].migrateOpenCyclesToTwoInstantModel,
        {},
      ));
    expect(result.totalOpenSeen).toBe(1);
    expect(result.skipped).toBe(1);
  });
});
