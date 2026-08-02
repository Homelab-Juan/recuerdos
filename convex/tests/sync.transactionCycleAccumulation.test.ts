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

// Setup shape mirrors convex/tests/cycleAccumulation.test.ts (same credit
// account fields the real schema requires), but this test drives
// `api.sync.index.applyChanges` instead of the legacy createTransaction
// mutation.
async function setupCreditCard(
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
      name: "Visa Oro",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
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
    categoryId: Id<"finance_categories">;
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
      categoryId: args.categoryId,
      name: "Cycle " + args.cycleStartDayKey,
      amount: args.amount,
      kind: "billing_cycle",
      frequency: "monthly",
      dayOfMonth: 26,
      hour: 0,
      isActive: true,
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

function pushTransactionInsert(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  recordId: string,
  payload: Record<string, unknown>,
  now: number,
) {
  return t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
    changes: [
      {
        tableName: "finance_transactions",
        recordId,
        operation: "insert" as const,
        payload,
        clientId: "client-1",
        clientTimestamp: now,
      },
    ],
  });
}

describe("applyChanges finance_transactions → credit-card cycle accumulation (Phase C)", () => {
  it("inserts a sync transaction into its open billing cycle (+50 on a 100 cycle)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupCreditCard(t);
    const now = Date.now();

    const cycleId = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      categoryId,
      cycleStatus: "open",
      cycleStartDayKey: "2026-08-01",
      cycleEndDayKey: "2026-08-31",
      amount: 100,
    });

    const result = await pushTransactionInsert(
      t,
      userId,
      "sync-credit-tx-1",
      {
        userId,
        accountId: creditId,
        amount: 50,
        kind: "expense",
        dayKey: "2026-08-10",
        occurredAt: now,
        createdAt: now,
        updatedAt: now,
      },
      now,
    );

    expect(result.accepted).toEqual(["sync-credit-tx-1"]);
    expect(result.rejected).toEqual([]);

    const txs = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(txs).toHaveLength(1);
    expect(txs[0].accountId).toBe(creditId);
    expect(txs[0].amount).toBe(50);
    expect(txs[0].kind).toBe("expense");
    expect(txs[0].dayKey).toBe("2026-08-10");
    expect(txs[0].userId).toBe(userId);

    const cycle = await t.run(async (ctx) =>
      ctx.db.get("finance_recurring", cycleId),
    );
    expect(cycle?._id).toBe(cycleId);
    expect(cycle?.amount).toBe(150);
    expect(cycle?.cycleStatus).toBe("open");
  });

  it("is a no-op for cycles when the sync insert targets a non-credit account", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupCreditCard(t);
    const now = Date.now();

    const cycleId = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      categoryId,
      cycleStatus: "open",
      cycleStartDayKey: "2026-08-01",
      cycleEndDayKey: "2026-08-31",
      amount: 100,
    });

    const result = await pushTransactionInsert(
      t,
      userId,
      "sync-checking-tx-1",
      {
        userId,
        accountId: checkingId,
        amount: 50,
        kind: "expense",
        dayKey: "2026-08-10",
        occurredAt: now,
        createdAt: now,
        updatedAt: now,
      },
      now,
    );

    expect(result.accepted).toEqual(["sync-checking-tx-1"]);
    expect(result.rejected).toEqual([]);

    const txs = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(txs).toHaveLength(1);
    expect(txs[0].accountId).toBe(checkingId);

    const cycle = await t.run(async (ctx) =>
      ctx.db.get("finance_recurring", cycleId),
    );
    expect(cycle?.amount).toBe(100);
    expect(cycle?.cycleStatus).toBe("open");
  });

  it("accepts a sync insert whose dayKey is outside the open cycle and flags it unattributed", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupCreditCard(t);
    const now = Date.now();

    const cycleId = await insertCycle(t, {
      userId,
      creditId,
      checkingId,
      categoryId,
      cycleStatus: "open",
      cycleStartDayKey: "2026-08-01",
      cycleEndDayKey: "2026-08-31",
      amount: 100,
    });

    const result = await pushTransactionInsert(
      t,
      userId,
      "sync-outside-tx-1",
      {
        userId,
        accountId: creditId,
        amount: 25,
        kind: "expense",
        dayKey: "2026-09-15",
        occurredAt: now,
        createdAt: now,
        updatedAt: now,
      },
      now,
    );

    expect(result.accepted).toEqual(["sync-outside-tx-1"]);
    expect(result.rejected).toEqual([]);

    const txs = await t.run(async (ctx) =>
      ctx.db.query("finance_transactions").collect(),
    );
    expect(txs).toHaveLength(1);
    expect(txs[0].cycleAttributionStatus).toBe("unattributed");

    const cycle = await t.run(async (ctx) =>
      ctx.db.get("finance_recurring", cycleId),
    );
    expect(cycle?.amount).toBe(100);
    expect(cycle?.cycleStatus).toBe("open");
  });
});
