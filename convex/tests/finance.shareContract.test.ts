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

async function setupAccountGrantFixture(t: ReturnType<typeof convexTest>) {
  const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // PR — dedicated budgets: both users need an active budget.
  await t.run(async (ctx) => {
    const ob = await ctx.db.insert("finance_budgets", {
      userId: ownerId,
      name: "Owner budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(ownerId, { activeBudgetId: ob });
    const gb = await ctx.db.insert("finance_budgets", {
      userId: granteeId,
      name: "Grantee budget",
      isDeleted: false,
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
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: ownerId,
      name: "Cat",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("social_share_grants", {
      ownerId,
      granterId: ownerId,
      granteeId,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: accountId,
      },
      isActive: true,
      grantedAt: 0,
    }),
  );
  return { ownerId, granteeId, accountId, categoryId };
}

async function setupCategoryGrantFixture(t: ReturnType<typeof convexTest>) {
  const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // PR — dedicated budgets: both users need an active budget.
  await t.run(async (ctx) => {
    const ob = await ctx.db.insert("finance_budgets", {
      userId: ownerId,
      name: "Owner budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(ownerId, { activeBudgetId: ob });
    const gb = await ctx.db.insert("finance_budgets", {
      userId: granteeId,
      name: "Grantee budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(granteeId, { activeBudgetId: gb });
  });
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: ownerId,
      name: "Cat",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("social_share_grants", {
      ownerId,
      granterId: ownerId,
      granteeId,
      root: {
        domainId: "finance",
        entityType: "category",
        entityId: categoryId,
      },
      isActive: true,
      grantedAt: 0,
    }),
  );
  return { ownerId, granteeId, categoryId };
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
        isDeleted: false,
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
        isDeleted: false,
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
        isDeleted: false,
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

  it("category on a shared account is visible via account-root cascade", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    // Both users need an active budget (required by budget engine).
    await t.run(async (ctx) => {
      const ob = await ctx.db.insert("finance_budgets", {
        userId: ownerId, name: "OB", isDeleted: false, createdAt: 0, updatedAt: 0,
      });
      await ctx.db.patch(ownerId, { activeBudgetId: ob });
      const gb = await ctx.db.insert("finance_budgets", {
        userId: granteeId, name: "GB", isDeleted: false, createdAt: 0, updatedAt: 0,
      });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });

    // Create an account (like Sabadell), a category (like Nomina),
    // and a transaction linking them.
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId, name: "Sabadell", type: "checking",
        currency: "EUR", initialBalance: 0, currentBalance: 0,
        isDeleted: false, createdAt: 0, updatedAt: 0,
      }),
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId, name: "Nomina",
        isDeleted: false, createdAt: 0, updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: ownerId, accountId, categoryId,
        occurredAt: 0, dayKey: "2026-01-01", amount: 1000,
        kind: "income", source: "manual",
        createdAt: 0, updatedAt: 0,
      }),
    );

    // Friendship between owner and grantee (required for visibility check).
    const [userLow, userHigh] = [ownerId, granteeId].sort();
    await t.run(async (ctx) =>
      ctx.db.insert("social_friends", { userLow, userHigh, friendSince: 0 }),
    );

    // Grant on the account (no direct grant on the category).
    await t.run(async (ctx) =>
      ctx.db.insert("social_share_grants", {
        ownerId, granterId: ownerId, granteeId,
        root: { domainId: "finance", entityType: "account", entityId: accountId },
        isActive: true, grantedAt: 0,
      }),
    );

    // As the owner, check effective visibility for the category.
    const asOwner = t.withIdentity({ subject: ownerId });
    const result = await asOwner.query(
      api['finance/visibilityCheck'].checkEntityEffectiveVisibility,
      { entityType: "category", entityId: categoryId },
    );

    expect(result).toHaveLength(1);
    expect(result[0].friendUserId).toBe(granteeId);
    expect(result[0].hasDirectGrant).toBe(false);
    expect(result[0].effectiveAccess).toBe(true);
    expect(result[0].cascadeSources).toHaveLength(1);
    expect(result[0].cascadeSources[0].rootEntityType).toBe("account");
    expect(result[0].cascadeSources[0].rootEntityId).toBe(accountId);
    expect(result[0].cascadeSources[0].rootEntityName).toBe("Sabadell");
  });

  it("category-root grant exposes rules for that category", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, categoryId } = await setupCategoryGrantFixture(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const rules = await asGrantee.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "shared" },
    );
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.some((r: any) => r.isShared === true && r.ownerId === ownerId)).toBe(true);
  });

  it("a grantee sees shared goals in listGoalsWithProgress with isShared: true", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, categoryId } = await setupCategoryGrantFixture(t);

    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId: ownerId,
        name: "Trip",
        pillar: "savings",
        categoryId,
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // A rule that connects the goal to the category, so the
    // category-root traversal surfaces the goal to the grantee.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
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

    const asGrantee = t.withIdentity({ subject: granteeId });
    const goals = await asGrantee.query(
      api.finance.financeGoals.listGoalsWithProgress,
      { scope: "shared" },
    );
    const shared = goals.find((g: any) => g.isShared === true);
    expect(shared).toBeTruthy();
    expect(shared?.ownerId).toBe(ownerId);
  });
});
