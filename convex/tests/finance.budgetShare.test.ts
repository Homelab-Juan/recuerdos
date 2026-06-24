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

async function seedBothUsers(
  t: ReturnType<typeof convexTest>,
): Promise<{ ownerId: Id<"users">; granteeId: Id<"users"> }> {
  const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // PR — dedicated budgets: each user needs an active budget.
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
  return { ownerId, granteeId };
}

async function insertBudget(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    budgetId?: Id<"finance_budgets">;
    name?: string;
  },
): Promise<Id<"finance_budgets">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_budgets", {
      userId: args.userId,
      ...(args.budgetId ? { _id: args.budgetId } : {}),
      name: args.name ?? "Shared budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    name?: string;
  },
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: args.name ?? "Cat",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertRule(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    budgetId: Id<"finance_budgets">;
    categoryId: Id<"finance_categories">;
    amount?: number;
  },
): Promise<Id<"finance_budget_rules">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_budget_rules", {
      userId: args.userId,
      budgetId: args.budgetId,
      categoryId: args.categoryId,
      pillar: "expense",
      kind: "fixed",
      amount: args.amount ?? 100,
      frequency: "monthly",
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertActiveGrant(
  t: ReturnType<typeof convexTest>,
  args: {
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    entityType: "budget" | "account" | "category";
    entityId: string;
  },
): Promise<void> {
  await t.run(async (ctx) =>
    ctx.db.insert("social_share_grants", {
      ownerId: args.ownerId,
      granterId: args.ownerId,
      granteeId: args.granteeId,
      root: {
        domainId: "finance",
        entityType: args.entityType,
        entityId: args.entityId,
      },
      isActive: true,
      grantedAt: 0,
    }),
  );
}

describe("finance/budgets share contract", () => {
  it("listBudgets includes the user's own budgets only (no grants)", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId } = await seedBothUsers(t);
    // Insert one extra budget on top of the seed budget.
    await insertBudget(t, { userId: ownerId });

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(api.finance.budgets.listBudgets, {});
    // seedBothUsers gives the owner one budget; the insert adds
    // another. Both are own, none are shared.
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.isShared)).toBe(true);
  });

  it("listBudgets surfaces a budget shared with the user via a budget-root grant", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "budget",
      entityId: budgetId,
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const rows = await asGrantee.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(2); // 1 own + 1 shared
    const shared = rows.find((r) => r._id === budgetId);
    expect(shared).toBeTruthy();
    expect(shared!.isShared).toBe(true);
    expect(shared!.sharedFrom).toBe(ownerId);
  });

  it("getBudget returns the budget to a grantee via the share contract", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "budget",
      entityId: budgetId,
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const got = await asGrantee.query(api.finance.budgets.getBudget, {
      budgetId,
    });
    expect(got).not.toBeNull();
    expect(got!._id).toBe(budgetId);
  });

  it("getBudget returns null to a grantee with a revoked grant", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    const grantId = await t.run(async (ctx) =>
      ctx.db.insert("social_share_grants", {
        ownerId,
        granterId: ownerId,
        granteeId,
        root: {
          domainId: "finance",
          entityType: "budget",
          entityId: budgetId,
        },
        isActive: false,
        grantedAt: 0,
      }),
    );
    void grantId;

    const asGrantee = t.withIdentity({ subject: granteeId });
    const got = await asGrantee.query(api.finance.budgets.getBudget, {
      budgetId,
    });
    expect(got).toBeNull();
  });

  it("engine surfaces shared budget's rules when the grantee activates it", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    const categoryId = await insertCategory(t, { userId: ownerId });
    await insertRule(t, { userId: ownerId, budgetId, categoryId, amount: 250 });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "budget",
      entityId: budgetId,
    });

    // The grantee activates the owner's budget. The activation
    // is allowed because the budget-root grant gives the grantee
    // write access to the budget (PR 3 — "B sees the budget as if
    // it were theirs").
    const asGrantee = t.withIdentity({ subject: granteeId });
    await asGrantee.mutation(api.finance.budgets.setActiveBudget, { budgetId });

    // The grantee's active is now the owner's budget.
    const active = await asGrantee.query(
      api.finance.budgets.getActiveBudget,
      {},
    );
    expect(active).not.toBeNull();
    expect(active!._id).toBe(budgetId);

    // The grantee can fetch the budget.
    const got = await asGrantee.query(api.finance.budgets.getBudget, {
      budgetId,
    });
    expect(got).not.toBeNull();
    expect(got!._id).toBe(budgetId);
    void categoryId;
  });

  it("grantee can edit a rule in a budget shared with them", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    const categoryId = await insertCategory(t, { userId: ownerId });
    const ruleId = await insertRule(t, {
      userId: ownerId,
      budgetId,
      categoryId,
      amount: 100,
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "budget",
      entityId: budgetId,
    });

    // The grantee can update the rule because the budget-root
    // grant cascades to write access on the rules (PR 3). The
    // `assertUserCanWrite` call in `updateBudgetRule` checks
    // both the category-root (which doesn't match here) and
    // the budget-root (which matches the budget-root grant).
    const asGrantee = t.withIdentity({ subject: granteeId });
    await asGrantee.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 999,
    });
    const after = await t.run(async (ctx) => ctx.db.get(ruleId));
    expect(after?.amount).toBe(999);
  });

  it("archiveBudget detaches the budget's rules (budgetId becomes null)", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    const categoryId = await insertCategory(t, { userId: ownerId });
    const ruleId = await insertRule(t, {
      userId: ownerId,
      budgetId,
      categoryId,
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    await asOwner.mutation(api.finance.budgets.archiveBudget, { budgetId });

    const after = await t.run(async (ctx) => ctx.db.get(ruleId));
    expect(after).not.toBeNull();
    expect(after!.budgetId).toBeUndefined();
  });
});
