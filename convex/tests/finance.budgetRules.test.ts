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
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Comida",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, categoryId };
}

describe("finance_budget_rules CRUD (PR 5)", () => {
  it("creates a fixed expense rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const result = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 450,
        frequency: "monthly",
      },
    );

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      userId,
      categoryId,
      pillar: "expense",
      kind: "fixed",
      amount: 450,
      frequency: "monthly",
    });
    expect(String(rules[0]._id)).toBe(result.id);
  });

  it("rejects a fixed rule without amount", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 0,
        frequency: "monthly",
      }),
    ).rejects.toThrow(/Importe inválido/);
  });

  it("rejects a goal-kind rule for an income pillar (income only supports fixed)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const goalId = await asUser.mutation(
      api.finance.financeGoals.createGoal,
      {
        name: "Test",
        pillar: "savings",
        targetAmount: 100,
        startDayKey: "2026-01-01",
      },
    ).then((r) => r.id);

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "income",
        kind: "goal",
        goalId: goalId as Id<"finance_goals">,
      }),
    ).rejects.toThrow(/Combinación pilar\/tipo inválida/);
  });

  it("is idempotent on (categoryId, pillar, kind)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const first = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
      },
    );
    const second = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
      },
    );
    expect(first.id).toBe(second.id);

    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
  });

  it("archives a rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
      },
    );
    await asUser.mutation(api.finance.budgetRules.archiveBudgetRule, {
      ruleId: id as Id<"finance_budget_rules">,
    });
    const after = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").first(),
    );
    expect(after?.isDeleted).toBe(true);
    expect(after?.isActive).toBe(false);
  });

  it("creates a one_month punctual rule anchored to the current month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "one_month",
        amount: 75,
        monthKey: "2026-06",
      },
    );

    const rule = await t.run(async (ctx) =>
      ctx.db.get(id as Id<"finance_budget_rules">),
    );
    expect(rule).toMatchObject({
      userId,
      categoryId,
      pillar: "expense",
      kind: "one_month",
      amount: 75,
      monthKey: "2026-06",
    });
    expect(rule?.frequency).toBeUndefined();
    expect(rule?.goalId).toBeUndefined();
  });

  it("rejects a one_month rule with a frequency", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "expense",
        kind: "one_month",
        amount: 75,
        monthKey: "2026-06",
        frequency: "monthly" as any,
      }),
    ).rejects.toThrow(/no admite frequency/);
  });

  it("rejects one_month on savings (goal-shaped pillars)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "savings",
        kind: "one_month",
        amount: 100,
        monthKey: "2026-06",
      }),
    ).rejects.toThrow(/Combinación pilar\/tipo inválida/);
  });
});

describe("finance_budget_rules write delegation (grants)", () => {
  async function setupGrant(
    t: ReturnType<typeof convexTest>,
  ): Promise<{
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    categoryId: Id<"finance_categories">;
  }> {
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Shared cat",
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

  it("a grantee of a category can createBudgetRule on it", async () => {
    const t = convexTest({ schema, modules });
    const { granteeId, categoryId } = await setupGrant(t);
    const asGrantee = t.withIdentity({ subject: granteeId });

    const { id } = await asGrantee.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 75,
        frequency: "monthly",
      },
    );
    const rules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(rules).toHaveLength(1);
    expect(String(rules[0]._id)).toBe(id);
    expect(rules[0].userId).toBe(granteeId);
  });

  it("a non-grantee cannot createBudgetRule on a category they do not own", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId: _granteeId, categoryId } = await setupGrant(t);
    const otherUserId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    void ownerId;
    const asOther = t.withIdentity({ subject: otherUserId });

    await expect(
      asOther.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 75,
        frequency: "monthly",
      }),
    ).rejects.toThrow();
  });

  it("a grantee can updateBudgetRule on a rule they do not own", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, categoryId } = await setupGrant(t);
    const asOwner = t.withIdentity({ subject: ownerId });
    const asGrantee = t.withIdentity({ subject: granteeId });

    const { id } = await asOwner.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
      },
    );

    await asGrantee.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId: id as Id<"finance_budget_rules">,
      amount: 90,
    });

    const rule = await t.run(async (ctx) =>
      ctx.db.get(id as Id<"finance_budget_rules">),
    );
    expect(rule?.amount).toBe(90);
  });

  it("a grantee can archiveBudgetRule on a rule they do not own", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, categoryId } = await setupGrant(t);
    const asOwner = t.withIdentity({ subject: ownerId });
    const asGrantee = t.withIdentity({ subject: granteeId });

    const { id } = await asOwner.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
      },
    );

    await asGrantee.mutation(api.finance.budgetRules.archiveBudgetRule, {
      ruleId: id as Id<"finance_budget_rules">,
    });
    const rule = await t.run(async (ctx) =>
      ctx.db.get(id as Id<"finance_budget_rules">),
    );
    expect(rule?.isDeleted).toBe(true);
  });

  it("listBudgetRules tags shared rules with isShared + ownerId", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, categoryId } = await setupGrant(t);
    const asOwner = t.withIdentity({ subject: ownerId });
    const asGrantee = t.withIdentity({ subject: granteeId });

    await asOwner.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId,
      pillar: "expense",
      kind: "fixed",
      amount: 33,
      frequency: "monthly",
    });

    const rows = await asGrantee.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "shared" },
    );
    expect(rows.length).toBeGreaterThan(0);
    const shared = rows.find((r: any) => r.isShared);
    expect(shared).toBeTruthy();
    expect(shared?.ownerId).toBe(ownerId);
    expect(granteeId).toBeTruthy();
  });
});

describe("finance_goals CRUD (PR 5)", () => {
  it("creates a savings goal", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(api.finance.financeGoals.createGoal, {
      name: "Vacaciones",
      pillar: "savings",
      targetAmount: 1500,
      startDayKey: "2026-01-01",
      estimatedGoalDayKey: "2026-12-01",
    });

    const goal = await t.run(async (ctx) => ctx.db.get(id));
    expect(goal).toMatchObject({
      userId,
      name: "Vacaciones",
      pillar: "savings",
      targetAmount: 1500,
      startDayKey: "2026-01-01",
      estimatedGoalDayKey: "2026-12-01",
      isActive: true,
    });
  });

  it("rejects an income/expense pillar for a goal", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.financeGoals.createGoal, {
        name: "Wrong",
        pillar: "expense" as any,
        targetAmount: 100,
        startDayKey: "2026-01-01",
      }),
    ).rejects.toThrow();
  });

  it("rejects non-positive target", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.financeGoals.createGoal, {
        name: "Wrong",
        pillar: "savings",
        targetAmount: 0,
        startDayKey: "2026-01-01",
      }),
    ).rejects.toThrow(/objetivo debe ser mayor que cero/);
  });

  it("updates target and pace", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(api.finance.financeGoals.createGoal, {
      name: "PC",
      pillar: "savings",
      targetAmount: 1000,
      startDayKey: "2026-01-01",
    });

    await asUser.mutation(api.finance.financeGoals.updateGoal, {
      goalId: id,
      targetAmount: 1200,
      userMonthlyPace: 100,
    });

    const goal = await t.run(async (ctx) => ctx.db.get(id));
    expect(goal?.targetAmount).toBe(1200);
    expect(goal?.userMonthlyPace).toBe(100);
  });

  it("archives a goal", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });

    const { id } = await asUser.mutation(api.finance.financeGoals.createGoal, {
      name: "Old",
      pillar: "savings",
      targetAmount: 100,
      startDayKey: "2026-01-01",
    });
    await asUser.mutation(api.finance.financeGoals.archiveGoal, { goalId: id });
    const after = await t.run(async (ctx) => ctx.db.get(id));
    expect(after?.isDeleted).toBe(true);
    expect(after?.isActive).toBe(false);
  });
});

describe("finance_budget_rules monthOfYear (yearly rules)", () => {
  // Regression: the form's datepicker sends an explicit
  // `monthOfYear` for yearly rules so the user can target any
  // month (e.g. August for "Impuesto coche") regardless of
  // when they tap Create. The mutation must accept and store
  // the field, and the engine reads it back. The earlier
  // behavior derived the month implicitly from `createdAt`,
  // which made the form's datepicker impossible to wire up.
  it("stores monthOfYear on create when frequency is yearly", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const result = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        monthOfYear: 8,
      },
    );

    const row = await t.run(async (ctx) => ctx.db.get(result.id));
    expect(row?.monthOfYear).toBe(8);
    expect(row?.frequency).toBe("yearly");
  });

  it("rejects monthOfYear out of range for a yearly rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        monthOfYear: 13,
      }),
    ).rejects.toThrow(/Mes inválido/i);

    await expect(
      asUser.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        monthOfYear: 0,
      }),
    ).rejects.toThrow(/Mes inválido/i);
  });

  it("does not require monthOfYear for non-yearly frequencies", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const result = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "monthly",
      },
    );

    const row = await t.run(async (ctx) => ctx.db.get(result.id));
    expect(row?.monthOfYear).toBeUndefined();
  });

  it("updates monthOfYear on an existing yearly rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const created = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        monthOfYear: 3,
      },
    );
    expect(
      (await t.run(async (ctx) => ctx.db.get(created.id)))?.monthOfYear,
    ).toBe(3);

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId: created.id,
      monthOfYear: 10,
    });

    expect(
      (await t.run(async (ctx) => ctx.db.get(created.id)))?.monthOfYear,
    ).toBe(10);
  });

  // Regression: a yearly rule anchored to August must NOT
  // block a new yearly rule anchored to March on the same
  // category — they're different budgets. The earlier
  // idempotency keyed on (user, category, pillar, kind) only,
  // which would have made the second create return the
  // existing August rule's id instead of inserting a new row.
  it("allows two yearly rules on the same category for different months", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const august = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        monthOfYear: 8,
      },
    );
    const march = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "yearly",
        monthOfYear: 3,
      },
    );

    expect(august.id).not.toBe(march.id);

    const augustRow = await t.run(async (ctx) => ctx.db.get(august.id));
    const marchRow = await t.run(async (ctx) => ctx.db.get(march.id));
    expect(augustRow?.monthOfYear).toBe(8);
    expect(marchRow?.monthOfYear).toBe(3);
  });

  // The earlier idempotency still holds for non-yearly
  // kinds: a second monthly rule on the same category
  // returns the existing one (no duplicate row inserted).
  it("still dedupes non-yearly rules on the same (user, category, pillar, kind)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const first = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "monthly",
      },
    );
    const second = await asUser.mutation(
      api.finance.budgetRules.createBudgetRule,
      {
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "monthly",
      },
    );
    expect(first.id).toBe(second.id);
  });
});
