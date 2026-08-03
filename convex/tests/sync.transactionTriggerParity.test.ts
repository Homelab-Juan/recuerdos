/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// ────────────────────────────────────────────────────────────────────────────
// Server trigger parity (doc 14): sync-applied finance_transactions writes
// must maintain the three server-side derived stores exactly like the direct
// Convex mutations (createTransaction / updateTransaction / deleteTransaction)
// do through the custom trigger in convex/finance/functions.ts:
//   1. finance_credit_cycles accumulated amount (via
//      applyTransactionToCreditCardCycle / applyTransactionDiffToCycles)
//   2. finance_account_balances (movementForAccount diffs)
//   3. finance_monthly_summaries (applyTransactionToSummaries)
// ────────────────────────────────────────────────────────────────────────────

async function setupBase(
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

async function insertAccount(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name: string,
  type: "checking" | "savings" | "investment" | "credit",
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name,
      type,
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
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

async function insertLoan(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
): Promise<Id<"finance_loans">> {
  const now = Date.now();
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_loans", {
      userId,
      name: "Car loan",
      startDate: "2026-01-01",
      termMonths: 12,
      paymentDay: 5,
      rateType: "fixed",
      initialRate: 0.05,
      currentInstallment: 1,
      firstInstallment: 100,
      firstInstallmentDayKey: "2026-02-05",
      remainingPrincipal: 1000,
      createdAt: now,
      updatedAt: now,
    }),
  );
}

function txPayload(
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  amount: number,
  dayKey: string,
  now: number,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    userId,
    accountId,
    amount,
    kind: "expense",
    dayKey,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

function pushInsert(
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

function pushUpdate(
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
        operation: "update" as const,
        payload,
        clientId: "client-1",
        clientTimestamp: now,
      },
    ],
  });
}

function pushDelete(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  recordId: string,
  now: number,
) {
  return t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
    changes: [
      {
        tableName: "finance_transactions",
        recordId,
        operation: "delete" as const,
        payload: {},
        clientId: "client-1",
        clientTimestamp: now,
      },
    ],
  });
}

async function getCycleAmount(
  t: ReturnType<typeof convexTest>,
  cycleId: Id<"finance_recurring">,
): Promise<number> {
  const cycle = await t.run(async (ctx) => ctx.db.get("finance_recurring", cycleId));
  return cycle?.amount ?? 0;
}

async function getBalance(
  t: ReturnType<typeof convexTest>,
  accountId: Id<"finance_accounts">,
): Promise<number> {
  const rows = await t.run(async (ctx) =>
    ctx.db.query("finance_account_balances").collect(),
  );
  const row = rows.find((r) => r.accountId === accountId);
  return row?.movement ?? 0;
}

async function getSummary(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  monthKey: string,
): Promise<Doc<"finance_monthly_summaries"> | undefined> {
  const rows = await t.run(async (ctx) =>
    ctx.db.query("finance_monthly_summaries").collect(),
  );
  return rows.find((r) => r.userId === userId && r.monthKey === monthKey);
}

describe("applyChanges finance_transactions → server trigger parity (doc 14)", () => {
  it("sync insert on a credit account accumulates the cycle AND maintains balance + monthly summary", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const result = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, creditId, 50, "2026-08-10", now, { categoryId }),
      now,
    );
    expect(result.accepted).toEqual(["sync-tx-1"]);
    expect(result.rejected).toEqual([]);

    expect(await getCycleAmount(t, cycleId)).toBe(150);
    expect(await getBalance(t, creditId)).toBe(-50);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(50);
    expect(summary?.creditExpense).toBe(50);
    expect(summary?.income).toBe(0);
    expect(summary?.netBalance).toBe(-50);
  });

  it("sync update changing only the amount applies the old→new diff to cycle/balance/summary", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, creditId, 50, "2026-08-10", now, { categoryId }),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getCycleAmount(t, cycleId)).toBe(150);
    expect(await getBalance(t, creditId)).toBe(-50);

    const updated = await pushUpdate(t, userId, txId, { amount: 80 }, now);
    expect(updated.accepted).toEqual([txId]);

    expect(await getCycleAmount(t, cycleId)).toBe(180);
    expect(await getBalance(t, creditId)).toBe(-80);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(80);
    expect(summary?.creditExpense).toBe(80);
  });

  it("sync update moving a tx onto a credit account starts cycle accumulation and moves the balance", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, checkingId, 40, "2026-08-10", now, { categoryId }),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getCycleAmount(t, cycleId)).toBe(100);
    expect(await getBalance(t, checkingId)).toBe(-40);
    expect(await getBalance(t, creditId)).toBe(0);

    const updated = await pushUpdate(t, userId, txId, { accountId: creditId }, now);
    expect(updated.accepted).toEqual([txId]);

    expect(await getCycleAmount(t, cycleId)).toBe(140);
    expect(await getBalance(t, checkingId)).toBe(0);
    expect(await getBalance(t, creditId)).toBe(-40);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(40);
    expect(summary?.creditExpense).toBe(40);
  });

  it("sync update moving a tx off a credit account stops cycle accumulation and reverses the balance", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, creditId, 30, "2026-08-10", now, { categoryId }),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getCycleAmount(t, cycleId)).toBe(130);
    expect(await getBalance(t, creditId)).toBe(-30);

    const updated = await pushUpdate(t, userId, txId, { accountId: checkingId }, now);
    expect(updated.accepted).toEqual([txId]);

    expect(await getCycleAmount(t, cycleId)).toBe(100);
    expect(await getBalance(t, creditId)).toBe(0);
    expect(await getBalance(t, checkingId)).toBe(-30);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(30);
    expect(summary?.creditExpense).toBe(0);
  });

  it("sync update moving a tx to a different (non-credit) account corrects both balances", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
    const now = Date.now();

    const checkingB = await insertAccount(t, userId, "Checking B", "checking");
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, checkingId, 30, "2026-08-10", now),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getBalance(t, checkingId)).toBe(-30);
    expect(await getBalance(t, checkingB)).toBe(0);

    const updated = await pushUpdate(t, userId, txId, { accountId: checkingB }, now);
    expect(updated.accepted).toEqual([txId]);

    expect(await getBalance(t, checkingId)).toBe(0);
    expect(await getBalance(t, checkingB)).toBe(-30);
    expect(await getCycleAmount(t, cycleId)).toBe(100);
  });

  it("sync delete of a credit-account transaction reverses cycle/balance/summary", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, creditId, 50, "2026-08-10", now, { categoryId }),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getCycleAmount(t, cycleId)).toBe(150);
    expect(await getBalance(t, creditId)).toBe(-50);

    const deleted = await pushDelete(t, userId, txId, now);
    expect(deleted.accepted).toEqual([txId]);

    expect(await getCycleAmount(t, cycleId)).toBe(100);
    expect(await getBalance(t, creditId)).toBe(0);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(0);
    expect(summary?.creditExpense).toBe(0);
  });

  it("sync delete of a non-credit transaction reverses balance/summary and never touches cycles", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, checkingId, 30, "2026-08-10", now),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getBalance(t, checkingId)).toBe(-30);

    const deleted = await pushDelete(t, userId, txId, now);
    expect(deleted.accepted).toEqual([txId]);

    expect(await getBalance(t, checkingId)).toBe(0);
    expect(await getCycleAmount(t, cycleId)).toBe(100);
    const summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(0);
    expect(summary?.creditExpense).toBe(0);
  });

  it("Fix 27 guard: a loanId:null update (cleanPayload strips null) does NOT spurious-alter cycle/balance/summary", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, checkingId, creditId } = await setupBase(t);
    const now = Date.now();

    const loanId = await insertLoan(t, userId);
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

    const inserted = await pushInsert(
      t,
      userId,
      "sync-tx-1",
      txPayload(userId, creditId, 50, "2026-08-10", now, { categoryId, loanId }),
      now,
    );
    const txId = inserted.insertIdMap["sync-tx-1"];

    expect(await getCycleAmount(t, cycleId)).toBe(150);
    expect(await getBalance(t, creditId)).toBe(-50);
    let summary = await getSummary(t, userId, "2026-08");
    expect(summary?.loanPayments).toEqual([{ loanId, amount: 50 }]);
    const loanBefore = await t.run(async (ctx) => ctx.db.get("finance_loans", loanId));
    expect(loanBefore?.totalPaid).toBe(50);

    const updated = await pushUpdate(t, userId, txId, { loanId: null }, now);
    expect(updated.accepted).toEqual([txId]);

    expect(await getCycleAmount(t, cycleId)).toBe(150);
    expect(await getBalance(t, creditId)).toBe(-50);
    summary = await getSummary(t, userId, "2026-08");
    expect(summary?.expense).toBe(50);
    expect(summary?.creditExpense).toBe(50);
    expect(summary?.loanPayments).toEqual([{ loanId, amount: 50 }]);
    const loanAfter = await t.run(async (ctx) => ctx.db.get("finance_loans", loanId));
    expect(loanAfter?.totalPaid).toBe(50);
  });
});
