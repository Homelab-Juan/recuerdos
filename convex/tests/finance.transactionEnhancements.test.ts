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

async function setupGoalAndAccount(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
  categoryId: Id<"finance_categories">;
  accountId: Id<"finance_accounts">;
  savingsAccountId: Id<"finance_accounts">;
  goalId: Id<"finance_goals">;
  ruleId: Id<"finance_budget_rules">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Vacaciones",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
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
  const savingsAccountId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Savings",
      type: "savings",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const goalId = await t.run(async (ctx) =>
    ctx.db.insert("finance_goals", {
      userId,
      name: "Vacaciones",
      pillar: "savings",
      targetAmount: 1500,
      startDayKey: "2026-01-01",
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const ruleId = await t.run(async (ctx) =>
    ctx.db.insert("finance_budget_rules", {
      userId,
      categoryId,
      pillar: "savings",
      kind: "goal",
      goalId,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, categoryId, accountId, savingsAccountId, goalId, ruleId };
}

describe("createTransactionWithAllocations (PR 6)", () => {
  it("creates a transfer with a positive goalAllocations entry", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, savingsAccountId, ruleId } = await setupGoalAndAccount(t);
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(
      api.finance.transactionEnhancements.createTransactionWithAllocations,
      {
        dayKey: "2026-06-15",
        accountId,
        toAccountId: savingsAccountId,
        amount: 100,
        kind: "transfer",
        goalAllocations: [{ ruleId, amount: 100, order: 0 }],
      },
    );

    const tx = await t.run(async (ctx) => ctx.db.get(id)) as Doc<"finance_transactions"> | null;
    expect(tx).toMatchObject({
      userId,
      accountId,
      toAccountId: savingsAccountId,
      amount: 100,
      kind: "transfer",
      pillar: "savings",
    });
    expect(tx?.goalAllocations).toHaveLength(1);
    expect(tx?.savingId).toBeDefined();
  });

  it("rejects an array whose sum exceeds the transaction net", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, savingsAccountId, ruleId } = await setupGoalAndAccount(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(
        api.finance.transactionEnhancements.createTransactionWithAllocations,
        {
          dayKey: "2026-06-15",
          accountId,
          toAccountId: savingsAccountId,
          amount: 50,
          kind: "transfer",
          goalAllocations: [{ ruleId, amount: 100, order: 0 }],
        },
      ),
    ).rejects.toThrow(/excede el importe/i);
  });

  it("rejects a withdrawal that would overdraw the goal's realized", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, savingsAccountId, ruleId } = await setupGoalAndAccount(t);
    const asUser = t.withIdentity({ subject: userId });

    // First, add some realized by creating a +100 allocation.
    await asUser.mutation(
      api.finance.transactionEnhancements.createTransactionWithAllocations,
      {
        dayKey: "2026-06-15",
        accountId,
        toAccountId: savingsAccountId,
        amount: 100,
        kind: "transfer",
        goalAllocations: [{ ruleId, amount: 100, order: 0 }],
      },
    );

    // Now try a withdrawal of 200 on a goal with only 100 realized.
    await expect(
      asUser.mutation(
        api.finance.transactionEnhancements.createTransactionWithAllocations,
        {
          dayKey: "2026-06-20",
          accountId,
          toAccountId: savingsAccountId,
          amount: 200,
          kind: "transfer",
          goalAllocations: [{ ruleId, amount: -200, order: 0 }],
        },
      ),
    ).rejects.toThrow(/retirada supera/i);
  });
});
