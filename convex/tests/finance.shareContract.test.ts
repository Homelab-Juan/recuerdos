/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function setupAccountGrantFixture(t: ReturnType<typeof convexTest>) {
  const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // PR — dedicated budgets: both users need an active budget.
  await t.run(async (ctx) => {
    const ob = await ctx.db.insert("finance_budgets", {
      userId: ownerId,
      name: "Owner budget",
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(ownerId, { activeBudgetId: ob });
    const gb = await ctx.db.insert("finance_budgets", {
      userId: granteeId,
      name: "Grantee budget",
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(granteeId, { activeBudgetId: gb });
  });
  const accountId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: ownerId,
      name: "Test",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: ownerId,
      name: "Cat",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId,
      granteeId,
      domain: "finance",
      resourceType: "account",
      resourceId: accountId,
      createdAt: 0,
      updatedAt: 0,
}),
  );
  return { ownerId, granteeId, accountId, categoryId };
}

describe("finance share contract: budget_rule + goal extension", () => {
  it("account-root grant exposes rules and goals through the engine", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, accountId, categoryId } = await setupAccountGrantFixture(t);

    // A budget rule owned by the grantor, attached to a category.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId: ownerId,
        name: "Trip",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // A goal-kind rule pointing at the goal.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId,
        pillar: "savings",
        kind: "goal",
        goalId,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const view = await asGrantee.query(
      api.finance.budgetEngine.getPillarBubbleView,
      { monthKey: "2026-01", scope: "shared" },
    );
    const sharedRows = view.rows.filter((r: any) => r.isShared);
    expect(sharedRows.length).toBeGreaterThan(0);
    expect(sharedRows[0]?.ownerId).toBe(ownerId);
  });
});
