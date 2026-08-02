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

async function insertUser(
  t: ReturnType<typeof convexTest>,
): Promise<Id<"users">> {
  return await t.run(async (ctx) => ctx.db.insert("users", {}));
}

async function insertAccount(
  t: ReturnType<typeof convexTest>,
  args: { userId: Id<"users">; name?: string },
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: args.userId,
      name: args.name ?? "Test",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: { userId: Id<"users">; name?: string },
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: args.name ?? "Cat",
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
    entityType: "account" | "category" | "store";
    entityId: string;
  },
): Promise<Id<"share_grants">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: args.ownerId,
      granteeId: args.granteeId,
      domain: "finance",
      resourceType: args.entityType,
      resourceId: args.entityId,
      createdAt: 0,
    }),
  );
}

/**
 * PR — dedicated budgets: each user needs an active budget for
 * the engine filter.
 */
async function activateBudgetsForBoth(
  t: ReturnType<typeof convexTest>,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
): Promise<void> {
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
}

async function insertTransaction(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    dayKey?: string;
  },
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: args.userId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      dayKey: args.dayKey ?? "2026-06-15",
      occurredAt: 0,
      kind: "expense",
      amount: 10,
      isSplit: false,
      excludeFromBudget: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("budgetTree: owner-side visibility (PR 6)", () => {
  it("owner does NOT see the grantee's rule on the shared account's category (rules are budget-scoped)", async () => {
    // PR — dedicated budgets: rules are now budget-scoped. A
    // grantee-created rule lives in the grantee's budget. The
    // owner (who has a different active budget) does not see it
    // through the engine. To share a rule with the owner, the
    // grantee must share their budget (PR 3).
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    await activateBudgetsForBoth(t, ownerId, granteeId);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Grantee's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: granteesCategoryId,
    });
    const asGrantee = t.withIdentity({ subject: granteeId });
    // The grantee's rule lives in the grantee's active budget.
    await t.run(async (ctx) => {
      const grantee = await ctx.db.get(granteeId);
      await ctx.db.insert("finance_budget_rules", {
        userId: granteeId,
        categoryId: granteesCategoryId,
        budgetId: grantee?.activeBudgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 250,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      });
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const tree = await asOwner.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "all",
    });

    // The owner has their own active budget with no rules on
    // this category, so the rule's planned amount is NOT in
    // the owner's tree. The category may still appear (because
    // of the owner's transaction on it), but with planned = 0.
    const ownerNode = tree.byCategoryId[granteesCategoryId];
    if (ownerNode) {
      expect(ownerNode.planned).toBe(0);
    }

    // The grantee sees the rule in their own tree.
    const granteeTree = await asGrantee.query(
      api.finance.budgetTree.getBudgetTree,
      { monthKey: "2026-06", scope: "all" },
    );
    const node = granteeTree.byCategoryId[granteesCategoryId];
    expect(node).toBeTruthy();
    // The budget tree negates planned for the expense pillar
    // (line 389: sign = r.pillar === "expense" ? -1 : 1). So
    // a 250 expense rule produces planned = -250, not +250.
    expect(node?.planned).toBeLessThanOrEqual(-250);
  });

  it("owner does NOT see a grantee's rule for a private-only category", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    await activateBudgetsForBoth(t, ownerId, granteeId);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesPrivateAccountId = await insertAccount(t, {
      userId: granteeId,
      name: "Grantee's private",
    });
    const privateCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Private only",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: granteeId,
      accountId: granteesPrivateAccountId,
      categoryId: privateCategoryId,
    });
    const asGrantee = t.withIdentity({ subject: granteeId });
    // The grantee's rule lives in the grantee's active budget.
    await t.run(async (ctx) => {
      const grantee = await ctx.db.get(granteeId);
      await ctx.db.insert("finance_budget_rules", {
        userId: granteeId,
        categoryId: privateCategoryId,
        budgetId: grantee?.activeBudgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 999,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      });
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const tree = await asOwner.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "all",
    });

    const node = tree.byCategoryId[privateCategoryId];
    expect(node).toBeUndefined();
  });

  it("privacy: owner's tree does not surface another user's private category IDs", async () => {
    // User A and user B exist. B has a private account and
    // creates transactions on it with B's category. A has no
    // grant to B's account. A's getBudgetTree must NOT
    // surface B's category ID in incomeCategoryIds or
    // expenseCategoryIds.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const otherUserId = await insertUser(t);
    const ownersAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Owner's account",
    });
    const othersAccountId = await insertAccount(t, {
      userId: otherUserId,
      name: "Other's account",
    });
    const othersCategoryId = await insertCategory(t, {
      userId: otherUserId,
      name: "Other's category",
    });
    await insertTransaction(t, {
      userId: otherUserId,
      accountId: othersAccountId,
      categoryId: othersCategoryId,
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const tree = await asOwner.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "all",
    });

    expect(tree.incomeCategoryIds).not.toContain(othersCategoryId);
    expect(tree.expenseCategoryIds).not.toContain(othersCategoryId);
    expect(tree.byCategoryId[othersCategoryId]).toBeUndefined();
  });

  it("privacy: owner's year grid does not surface other users' category IDs", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const otherUserId = await insertUser(t);
    await insertAccount(t, { userId: ownerId, name: "Owner's account" });
    const othersAccountId = await insertAccount(t, {
      userId: otherUserId,
      name: "Other's account",
    });
    const othersCategoryId = await insertCategory(t, {
      userId: otherUserId,
      name: "Other's category",
    });
    await insertTransaction(t, {
      userId: otherUserId,
      accountId: othersAccountId,
      categoryId: othersCategoryId,
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const year = await asOwner.query(
      api.finance.budgetTree.getBudgetTreeForYear,
      { year: 2026, scope: "all" },
    );
    for (const m of year.months) {
      const monthTree = year.byMonth[m];
      expect(monthTree.incomeCategoryIds).not.toContain(othersCategoryId);
      expect(monthTree.expenseCategoryIds).not.toContain(othersCategoryId);
    }
  });

  it("owner still sees their own transactions on the shared account", async () => {
    // Sanity: the privacy fix doesn't break the owner's own
    // transactions on a shared account.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    await activateBudgetsForBoth(t, ownerId, granteeId);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const ownersCategoryId = await insertCategory(t, {
      userId: ownerId,
      name: "Owner's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: ownersCategoryId,
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const tree = await asOwner.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "all",
    });

    expect(tree.byCategoryId[ownersCategoryId]).toBeTruthy();
  });
});
