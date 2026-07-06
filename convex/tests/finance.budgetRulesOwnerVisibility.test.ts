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

describe("listBudgetRules: owner-side visibility (PR 4)", () => {
  it("owner does NOT see the grantee's rule when the grantee has their own active budget (rules are budget-scoped)", async () => {
    // PR — dedicated budgets: rules are now budget-scoped. A
    // grantee-created rule lives in the grantee's budget; the
    // owner (who has a different active budget) does not see it
    // through listBudgetRules. To share a rule with the owner
    // across accounts, the grantee must share their budget
    // (PR 3) — the account-root cascade no longer surfaces
    // grantee-owned rules.
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: each user needs an active budget.
    await t.run(async (ctx) => {
      const ob = await ctx.db.insert("finance_budgets", { userId: ownerId, name: "Owner budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(ownerId, { activeBudgetId: ob });
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
    const sharedAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const granteesCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: granteeId,
        name: "Grantee's category",
        isDeleted: false,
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
        resourceId: sharedAccountId,
        createdAt: 0,
}),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId: sharedAccountId,
        categoryId: granteesCategoryId,
        dayKey: "2026-01-15",
        occurredAt: 0,
        kind: "expense",
        amount: 10,
        isSplit: false,
        excludeFromBudget: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asGrantee = t.withIdentity({ subject: granteeId });
    const { id: ruleId } = await asGrantee.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId: granteesCategoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
      },
    );

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "all" },
    );
    const ruleIds = (rows as Array<{ ruleId: Id<"finance_budget_rules"> }>).map(
      (r) => r.ruleId,
    );
    expect(ruleIds).not.toContain(ruleId);

    // The grantee still sees their own rule (sanity check).
    const asGranteeRows = await asGrantee.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "all" },
    );
    const granteeRuleIds = (
      asGranteeRows as Array<{ ruleId: Id<"finance_budget_rules"> }>
    ).map((r) => r.ruleId);
    expect(granteeRuleIds).toContain(ruleId);
  });

  it("owner does NOT see a grantee's rule for a category used only on a private account", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: each user needs an active budget.
    await t.run(async (ctx) => {
      const ob = await ctx.db.insert("finance_budgets", { userId: ownerId, name: "Owner budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(ownerId, { activeBudgetId: ob });
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
    const sharedAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const granteesPrivateAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: granteeId,
        name: "Grantee's private",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const privateCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: granteeId,
        name: "Private only",
        isDeleted: false,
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
        resourceId: sharedAccountId,
        createdAt: 0,
}),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: granteeId,
        accountId: granteesPrivateAccountId,
        categoryId: privateCategoryId,
        dayKey: "2026-01-15",
        occurredAt: 0,
        kind: "expense",
        amount: 10,
        isSplit: false,
        excludeFromBudget: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asGrantee = t.withIdentity({ subject: granteeId });
    const { id: ruleId } = await asGrantee.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId: privateCategoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
      },
    );

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "all" },
    );
    const ruleIds = (rows as Array<{ ruleId: Id<"finance_budget_rules"> }>).map(
      (r) => r.ruleId,
    );
    expect(ruleIds).not.toContain(ruleId);
  });

  it("grantee still sees the owner's rule (snapshot path is unchanged)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: each user needs an active budget.
    await t.run(async (ctx) => {
      const ob = await ctx.db.insert("finance_budgets", { userId: ownerId, name: "Owner budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(ownerId, { activeBudgetId: ob });
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
    const sharedAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ownersCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Owner's category",
        isDeleted: false,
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
        resourceId: sharedAccountId,
        createdAt: 0,
}),
    );
    // Add a transaction on the shared account using the owner's category
    // so the snapshot can discover the budget rule.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId: sharedAccountId,
        categoryId: ownersCategoryId,
        occurredAt: 0,
        dayKey: "2026-01-01",
        amount: 100,
        kind: "expense",
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asOwner = t.withIdentity({ subject: ownerId });
    const { id: ruleId } = await asOwner.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId: ownersCategoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        frequency: "monthly",
      },
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const rows = await asGrantee.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "shared" },
    );
    const ruleIds = (rows as Array<{ ruleId: Id<"finance_budget_rules"> }>).map(
      (r) => r.ruleId,
    );
    expect(ruleIds).toContain(ruleId);
  });

  it("dedups when the same rule is reachable through both the OWNED path and the visible-category path", async () => {
    // Owner's own rule, on a category the owner owns, used on
    // the shared account. The rule appears in both the OWNED
    // filter (r.userId === userId) and the new visible-category
    // filter (categoryId in visible set). Should appear once.
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: each user needs an active budget.
    await t.run(async (ctx) => {
      const ob = await ctx.db.insert("finance_budgets", { userId: ownerId, name: "Owner budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(ownerId, { activeBudgetId: ob });
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
    const sharedAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ownersCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Owner's category",
        isDeleted: false,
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
        resourceId: sharedAccountId,
        createdAt: 0,
}),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId: sharedAccountId,
        categoryId: ownersCategoryId,
        dayKey: "2026-01-15",
        occurredAt: 0,
        kind: "expense",
        amount: 10,
        isSplit: false,
        excludeFromBudget: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asOwner = t.withIdentity({ subject: ownerId });
    const { id: ruleId } = await asOwner.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId: ownersCategoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        frequency: "monthly",
      },
    );

    const rows = await asOwner.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "all" },
    );
    const matches = (
      rows as Array<{ ruleId: Id<"finance_budget_rules"> }>
    ).filter((r) => r.ruleId === ruleId);
    expect(matches.length).toBe(1);
  });
});
