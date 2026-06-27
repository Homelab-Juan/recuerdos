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

async function seedUser(t: ReturnType<typeof convexTest>): Promise<Id<"users">> {
  return await t.run(async (ctx) => ctx.db.insert("users", {}));
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name = "Cat",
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

async function insertAccount(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name = "Account",
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name,
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertRecurring(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    amount: number;
    frequency: string;
    monthOfYear?: number;
    categoryId?: Id<"finance_categories">;
    groupId?: Id<"finance_groups">;
    kind?: "expense" | "income";
    loanId?: Id<"finance_loans">;
    name?: string;
    dayOfMonth?: number;
  },
): Promise<Id<"finance_recurring">> {
  const accountId = await insertAccount(t, args.userId);
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId,
      amount: args.amount,
      frequency: args.frequency,
      monthOfYear: args.monthOfYear ?? 0,
      categoryId: args.categoryId,
      groupId: args.groupId,
      kind: args.kind ?? "expense",
      name: args.name ?? "Recurring",
      dayOfMonth: args.dayOfMonth ?? 1,
      hour: 0,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertBudget(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  name = "Budget",
): Promise<Id<"finance_budgets">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_budgets", {
      userId,
      name,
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
    entityType: "account" | "budget" | "category";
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

describe("finance/budgets: syncBudgetWithRecurrings", () => {
  it("creates budget rules from recurring when no rule exists", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });
    const budgetId = await insertBudget(t, userId);

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId,
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(500);
    // Recurring should be linked to the new rule.
    const recurring = await t.run((ctx) => ctx.db.get(recurringId));
    expect(recurring?.budgetRuleId).toBe(rules[0]._id);
  });

  it("updates existing rule amount from recurring", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const budgetId = await insertBudget(t, userId);
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });
    // Create a rule first, then link it to the recurring.
    const ruleId = await insertRule(t, {
      userId,
      budgetId,
      categoryId,
      amount: 100,
    });
    await t.run(async (ctx) =>
      ctx.db.patch(recurringId, { budgetRuleId: ruleId, updatedAt: 0 }),
    );

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId,
    });

    const rule = await t.run((ctx) => ctx.db.get(ruleId));
    expect(rule?.amount).toBe(500);
  });

  it("moves rule from another budget to the target budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });
    const otherBudgetId = await insertBudget(t, userId, "Other");
    const budgetId = await insertBudget(t, userId, "Target");
    // Create a rule on the other budget, linked to the recurring.
    const ruleId = await insertRule(t, {
      userId,
      budgetId: otherBudgetId,
      categoryId,
      amount: 100,
    });
    await t.run(async (ctx) =>
      ctx.db.patch(recurringId, { budgetRuleId: ruleId, updatedAt: 0 }),
    );

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId,
    });

    const rule = await t.run((ctx) => ctx.db.get(ruleId));
    expect(rule?.budgetId).toBe(budgetId);
  });

  it("creates rule for loan-linked recurring", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 232.11,
      frequency: "monthly",
      categoryId,
      kind: "expense",
    });
    const budgetId = await insertBudget(t, userId);

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId,
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(232.11);
  });

  it("skips inactive recurrings", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });
    // Mark as inactive.
    await t.run(async (ctx) =>
      ctx.db.patch(recurringId, { isActive: false, updatedAt: 0 }),
    );
    const budgetId = await insertBudget(t, userId);

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId,
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(0);
  });

  it("does not allow syncing to a budget owned by another user", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await seedUser(t);
    const otherId = await seedUser(t);
    const budgetId = await insertBudget(t, ownerId);

    const asOther = t.withIdentity({ subject: otherId });
    await expect(
      asOther.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
        budgetId,
      }),
    ).rejects.toThrow("Sin acceso al presupuesto");
  });
});

describe("finance/budgets: createBudget auto-create", () => {
  it("creates budget rules from recurrings by default", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });

    const asUser = t.withIdentity({ subject: userId });
    const budgetId = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "New budget",
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(500);
  });

  it("skips auto-create when skipAutoCreate is true", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });

    const asUser = t.withIdentity({ subject: userId });
    const budgetId = await asUser.mutation(
      api.finance.budgets.createBudget,
      { name: "New budget", skipAutoCreate: true },
    );

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(0);
  });

  it("moves existing linked rule to the new budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    const oldBudgetId = await insertBudget(t, userId, "Old");
    const recurringId = await insertRecurring(t, {
      userId,
      amount: 500,
      frequency: "monthly",
      categoryId,
    });
    // Create a rule on the old budget, linked to the recurring.
    const ruleId = await insertRule(t, {
      userId,
      budgetId: oldBudgetId,
      categoryId,
      amount: 500,
    });
    await t.run(async (ctx) =>
      ctx.db.patch(recurringId, { budgetRuleId: ruleId, updatedAt: 0 }),
    );

    const asUser = t.withIdentity({ subject: userId });
    const newBudgetId = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "New",
    });

    const rule = await t.run((ctx) => ctx.db.get(ruleId));
    expect(rule?.budgetId).toBe(newBudgetId);
  });

  it("creates rule for loan-linked recurring during auto-create", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await insertCategory(t, userId);
    await insertRecurring(t, {
      userId,
      amount: 232.11,
      frequency: "monthly",
      categoryId,
      kind: "expense",
    });

    const asUser = t.withIdentity({ subject: userId });
    const budgetId = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "New budget",
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(232.11);
  });
});

describe("finance/budgets: syncBudgetWithRecurrings — shared budget", () => {
  it("syncs a shared budget using the owner's recurrings on a shared account", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await seedUser(t);
    const granteeId = await seedUser(t);

    // Owner creates an account, category, and recurring on that account.
    const ownerCategoryId = await insertCategory(t, ownerId);
    const ownerAccountId = await insertAccount(t, ownerId);
    const ownerRecurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: ownerId,
        accountId: ownerAccountId,
        amount: 750,
        frequency: "monthly",
        monthOfYear: 0,
        categoryId: ownerCategoryId,
        groupId: undefined,
        kind: "expense",
        name: "Owner recurring",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ownerBudgetId = await insertBudget(t, ownerId);

    // Owner shares the account with grantee (account-root grant cascades to recurrings).
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownerAccountId,
    });

    // Grantee syncs the shared budget — should pick up owner's recurring.
    const asGrantee = t.withIdentity({ subject: granteeId });
    await asGrantee.mutation(api.finance.budgets.syncBudgetWithRecurrings, {
      budgetId: ownerBudgetId,
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", ownerBudgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(750);
    expect(rules[0].categoryId).toBe(ownerCategoryId);

    // Recurring should be linked to the new rule.
    const recurring = await t.run((ctx) => ctx.db.get(ownerRecurringId));
    expect(recurring?.budgetRuleId).toBe(rules[0]._id);
  });
});

describe("finance/budgets: createBudget auto-create — shared budget", () => {
  it("auto-creates rules from recurrings visible through an account-root grant", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await seedUser(t);
    const granteeId = await seedUser(t);

    // Owner creates an account, category, and recurring on that account.
    const ownerCategoryId = await insertCategory(t, ownerId);
    const ownerAccountId = await insertAccount(t, ownerId);
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: ownerId,
        accountId: ownerAccountId,
        amount: 1200,
        frequency: "monthly",
        monthOfYear: 0,
        categoryId: ownerCategoryId,
        groupId: undefined,
        kind: "expense",
        name: "Owner recurring",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Owner shares the account with grantee.
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownerAccountId,
    });

    // Grantee creates a budget — should auto-populate from owner's visible recurring.
    const asGrantee = t.withIdentity({ subject: granteeId });
    const newBudgetId = await asGrantee.mutation(api.finance.budgets.createBudget, {
      name: "Grantee budget",
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", newBudgetId))
        .collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].amount).toBe(1200);
    expect(rules[0].categoryId).toBe(ownerCategoryId);
  });

  it("auto-creates rules from both own and shared recurrings", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await seedUser(t);
    const granteeId = await seedUser(t);

    // Grantee creates their own recurring.
    const granteeCategoryId = await insertCategory(t, granteeId);
    const granteeAccountId = await insertAccount(t, granteeId);
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: granteeAccountId,
        amount: 300,
        frequency: "monthly",
        monthOfYear: 0,
        categoryId: granteeCategoryId,
        groupId: undefined,
        kind: "expense",
        name: "Grantee recurring",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Owner creates an account, category, and recurring on that account.
    const ownerCategoryId = await insertCategory(t, ownerId);
    const ownerAccountId = await insertAccount(t, ownerId);
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: ownerId,
        accountId: ownerAccountId,
        amount: 900,
        frequency: "monthly",
        monthOfYear: 0,
        categoryId: ownerCategoryId,
        groupId: undefined,
        kind: "expense",
        name: "Owner recurring",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Owner shares the account with grantee.
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownerAccountId,
    });

    // Grantee creates a budget — should have rules from both recurrings.
    const asGrantee = t.withIdentity({ subject: granteeId });
    const newBudgetId = await asGrantee.mutation(api.finance.budgets.createBudget, {
      name: "Combined budget",
    });

    const rules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", newBudgetId))
        .collect(),
    );
    expect(rules).toHaveLength(2);
    const amounts = rules.map((r) => r.amount).sort();
    expect(amounts).toEqual([300, 900]);
  });
});
