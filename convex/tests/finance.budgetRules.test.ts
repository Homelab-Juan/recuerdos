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
