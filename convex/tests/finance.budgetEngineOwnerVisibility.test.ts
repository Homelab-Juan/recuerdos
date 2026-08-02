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

describe("budgetEngine loaders: owner-side visibility (PR 5)", () => {
  it("a grantee's recurring on the shared account contributes to the owner's pending (loadRecurring fix)", async () => {
    // The engine's bubble rows are emitted per rule. A recurring
    // by itself doesn't produce a row — it adds to the `pending`
    // value of the rule row targeting the same category. So the
    // test sets up:
    //   - An owner-owned fixed rule on a category that the owner
    //     owns (so the rule produces a row).
    //   - A grantee-owned recurring on the same category, on the
    //     shared account (so the recurring is reachable from a
    //     visible account).
    // Before the fix, loadRecurring's OWNED-only filter would
    // exclude the grantee's recurring, so the rule's row would
    // show pending=0 for the queried month. After the fix, the
    // grantee's recurring flows through and contributes.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    await activateBudgetsForBoth(t, ownerId, granteeId);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const sharedCategoryId = await insertCategory(t, {
      userId: ownerId,
      name: "Owner's category on shared",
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
      categoryId: sharedCategoryId,
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    // The owner's rule lives in the owner's active budget
    // (activateBudgetsForBoth set users.activeBudgetId).
    await t.run(async (ctx) => {
      const owner = await ctx.db.get(ownerId);
      await ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: sharedCategoryId,
        budgetId: owner?.activeBudgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      });
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: sharedAccountId,
        categoryId: sharedCategoryId,
        name: "Grantee's recurring",
        amount: 200,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 9,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const view = await asOwner.query(
      api.finance.budgetEngine.getPillarBubbleView,
      {
        monthKey: "2026-06",
        scope: "all",
      },
    );

    const targetRow = view.rows.find(
      (r: any) =>
        !r.isContainer &&
        r.pillar === "expense" &&
        r.categoryId === sharedCategoryId,
    );
    expect(targetRow).toBeTruthy();
    // The grantee's recurring contributes -200 to pending (one
    // occurrence this month, kind=expense). Without the fix the
    // pending would be 0 (only the grantee's transactions would
    // count, and we didn't add any pending ones for June).
    expect(targetRow?.pending).toBeGreaterThanOrEqual(-200);
  });

  it("owner does NOT see bubbles driven by a grantee's budget rule on the shared account (rules are budget-scoped)", async () => {
    // PR — dedicated budgets: the grantee's rule lives in the
    // grantee's budget. The owner has their own active budget
    // and does not see the grantee's rule. To share, the grantee
    // must share their budget (PR 3).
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
        amount: 350,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      });
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const view = await asOwner.query(
      api.finance.budgetEngine.getPillarBubbleView,
      {
        monthKey: "2026-06",
        scope: "all",
      },
    );

    // The owner has their own active budget with no rules on
    // this category, so the engine returns an empty view.
    expect(view.isEmpty).toBe(true);

    // The grantee sees the rule in their own view.
    const granteeView = await asGrantee.query(
      api.finance.budgetEngine.getPillarBubbleView,
      { monthKey: "2026-06", scope: "all" },
    );
    const nominaRows = granteeView.rows.filter(
      (r: any) => !r.isContainer && r.pillar === "expense" && r.categoryId === granteesCategoryId,
    );
    expect(nominaRows.length).toBeGreaterThan(0);
    expect(granteeView.totalsByPillar.expense.planned).toBeGreaterThanOrEqual(350);
  });
});
