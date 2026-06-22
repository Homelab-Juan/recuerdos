/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function setupUser(t: ReturnType<typeof convexTest>) {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  return userId;
}

async function setupCategory(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name: string,
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function setupAccount(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  type: "checking" | "savings" | "investment" | "credit" = "checking",
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: `${type}-account`,
      type,
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function runBackfillPass(
  t: ReturnType<typeof convexTest>,
  pass: "savings" | "recurring" | "trackerGoals" | "transactions",
) {
  await t.mutation(internal.finance.migrateToGoals.runBackfill, { pass });
  // The backfill chains itself via ctx.scheduler.runAfter. Drain
  // everything it schedules so we observe the final state.
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}

describe("finance backfill (PR 2)", () => {
  it("migrates finance_savings to finance_goals + finance_budget_rules (kind: goal)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await setupUser(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_savings", {
        userId,
        name: "Vacaciones",
        targetAmount: 1500,
        targetDate: "2026-12-01",
        isDeleted: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    await runBackfillPass(t, "savings");

    const goals = await t.run(async (ctx) => ctx.db.query("finance_goals").collect());
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({
      userId,
      name: "Vacaciones",
      pillar: "savings",
      targetAmount: 1500,
      estimatedGoalDayKey: "2026-12-01",
      isActive: true,
      isDeleted: false,
    });

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      userId,
      pillar: "savings",
      kind: "goal",
      goalId: goals[0]._id,
      isActive: true,
      isDeleted: false,
    });
  });

  it("migrates non-loan finance_recurring to fixed rules", async () => {
    const t = convexTest({ schema, modules });
    const userId = await setupUser(t);
    const categoryId = await setupCategory(t, userId, "Alquiler");
    const accountId = await setupAccount(t, userId);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        name: "Alquiler",
        amount: 450,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 9,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await runBackfillPass(t, "recurring");

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      userId,
      categoryId,
      pillar: "expense",
      kind: "fixed",
      amount: 450,
      frequency: "monthly",
    });
  });

  it("skips recurring rows tied to a loan", async () => {
    const t = convexTest({ schema, modules });
    const userId = await setupUser(t);
    const categoryId = await setupCategory(t, userId, "Loan cat");
    const accountId = await setupAccount(t, userId);
    await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Préstamo coche",
        rateType: "fixed",
        initialRate: 5,
        termMonths: 36,
        paymentDay: 1,
        startDate: "2026-01-01",
        currentInstallment: 300,
        firstInstallment: 300,
        firstInstallmentDayKey: "2026-01-01",
        remainingPrincipal: 10000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        loanId: (await ctx.db.query("finance_loans").first())!._id,
        name: "Cuota coche",
        amount: 300,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 5,
        hour: 9,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await runBackfillPass(t, "recurring");

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(0);
  });

  it("migrates legacy savingId transactions to goalAllocations", async () => {
    const t = convexTest({ schema, modules });
    const userId = await setupUser(t);
    const accountId = await setupAccount(t, userId, "checking");
    const savingsAccountId = await setupAccount(t, userId, "savings");

    const savingId = await t.run(async (ctx) =>
      ctx.db.insert("finance_savings", {
        userId,
        name: "Vacaciones",
        targetAmount: 1500,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const txId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        toAccountId: savingsAccountId,
        amount: 200,
        kind: "transfer",
        savingId,
        dayKey: "2026-06-15",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await runBackfillPass(t, "savings");
    await runBackfillPass(t, "transactions");

    const tx = await t.run(async (ctx) => ctx.db.get(txId));
    expect(tx).toBeTruthy();
    expect(tx!.goalAllocations).toHaveLength(1);
    expect(tx!.goalAllocations![0]).toMatchObject({
      amount: 200,
      order: 0,
    });
    expect(tx!.pillar).toBe("savings");

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].kind).toBe("goal");
    expect(tx!.goalAllocations![0].ruleId).toBe(rules[0]._id);
  });

  it("is idempotent: re-running the backfill does not duplicate goals/rules", async () => {
    const t = convexTest({ schema, modules });
    const userId = await setupUser(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_savings", {
        userId,
        name: "Vacaciones",
        targetAmount: 1500,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await runBackfillPass(t, "savings");
    await runBackfillPass(t, "savings");

    const goals = await t.run(async (ctx) => ctx.db.query("finance_goals").collect());
    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(goals).toHaveLength(1);
    expect(rules).toHaveLength(1);
  });
});
