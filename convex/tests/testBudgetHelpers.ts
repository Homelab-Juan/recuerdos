// ── Shared test setup helpers ──────────────────────────────────────────────
//
// Used by the budget-engine test suite. Each test needs a user, an
// account, a budget, and the budget set as the user's active. The
// engine's active-budget filter (PR — dedicated budgets) means a
// rule without a `budgetId` is invisible. Tests that exercise the
// engine therefore need a budget wired up before the test body
// runs. This helper centralizes the bootstrap.

import type { Id } from "../_generated/dataModel";
import type { convexTest } from "convex-test";

export type SeededUser = {
  userId: Id<"users">;
  accountId: Id<"finance_accounts">;
  budgetId: Id<"finance_budgets">;
};

export async function seedUserWithBudget(
  t: ReturnType<typeof convexTest>,
  name: string = "Test budget",
): Promise<SeededUser> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {});
    const accountId = await ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    const budgetId = await ctx.db.insert("finance_budgets", {
      userId,
      name,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(userId, { activeBudgetId: budgetId });
    return { userId, accountId, budgetId };
  });
}

export async function createBudgetAndActivate(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name: string = "Test budget",
): Promise<Id<"finance_budgets">> {
  return await t.run(async (ctx) => {
    const budgetId = await ctx.db.insert("finance_budgets", {
      userId,
      name,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(userId, { activeBudgetId: budgetId });
    return budgetId;
  });
}
