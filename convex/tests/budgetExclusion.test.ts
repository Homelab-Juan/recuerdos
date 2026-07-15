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

async function setup(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
  categoryId: Id<"finance_categories">;
  accountId: Id<"finance_accounts">;
  budgetId: Id<"finance_budgets">;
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
  // PR — dedicated budgets: the user needs an active budget
  // for the engine filter.
  const budgetId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("finance_budgets", {
      userId,
      name: "Test budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(userId, { activeBudgetId: id });
    return id;
  });
  // A budget rule for the category — required so the engine surfaces
  // a row in getPillarBubbleView / getBudgetTree.
  await t.run(async (ctx) =>
    ctx.db.insert("finance_budget_rules", {
      userId,
      categoryId,
      budgetId,
      kind: "fixed",
      pillar: "expense",
      amount: 200,
      frequency: "monthly",
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, categoryId, accountId, budgetId };
}

describe("isBudgetedTransaction (budget exclusion flag)", () => {
  it("a transaction with excludeFromBudget: true is not counted in getPillarBubbleView", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        categoryId,
        dayKey: "2026-06-15",
        occurredAt: 0,
        excludeFromBudget: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const totalRealized = result.rows
      .filter((r: any) => r.pillar === "expense")
      .reduce((sum: number, r: any) => sum + r.realized, 0);
    // Excluded txs are not counted → realized is 0.
    expect(totalRealized).toBe(0);
  });

  it("a transaction without excludeFromBudget is counted in getPillarBubbleView", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        categoryId,
        dayKey: "2026-06-15",
        occurredAt: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });
    // Realized is signed (expense = negative). Assert the magnitude
    // matches the tx amount; the sign convention is tested elsewhere.
    const totalRealized = result.rows
      .filter((r: any) => r.pillar === "expense")
      .reduce((sum: number, r: any) => sum + r.realized, 0);
    expect(Math.abs(totalRealized)).toBe(100);
  });

  it("a transfer remains excluded (regression for the prior behavior)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId } = await setup(t);
    const savingsId = await t.run(async (ctx) =>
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

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        toAccountId: savingsId,
        amount: 100,
        kind: "transfer",
        dayKey: "2026-06-15",
        occurredAt: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const totalRealized = result.rows
      .filter((r: any) => r.pillar === "expense")
      .reduce((sum: number, r: any) => sum + r.realized, 0);
    expect(totalRealized).toBe(0);
  });
});
