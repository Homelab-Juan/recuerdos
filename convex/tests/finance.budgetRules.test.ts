/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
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
  budgetId: Id<"finance_budgets">;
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
  const budgetId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("finance_budgets", {
      userId,
      name: "Test budget",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(userId, { activeBudgetId: id });
    return id;
  });
  return { userId, categoryId, budgetId };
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
    ) as Doc<"finance_budget_rules"> | null;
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
      ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "category",
        resourceId: categoryId,
        createdAt: 0,
}),
    );
    // PR — dedicated budgets: both users need an active budget
    // (owner for createBudgetRule, grantee for the engine
    // filter).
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
    ) as Doc<"finance_budget_rules"> | null;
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
    ) as Doc<"finance_budget_rules"> | null;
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

    const goal = await t.run(async (ctx) => ctx.db.get(id)) as Doc<"finance_goals"> | null;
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

    const goal = await t.run(async (ctx) => ctx.db.get(id)) as Doc<"finance_goals"> | null;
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
    const after = await t.run(async (ctx) => ctx.db.get(id)) as Doc<"finance_goals"> | null;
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

    const row = await t.run(async (ctx) => ctx.db.get(result.id)) as Doc<"finance_budget_rules"> | null;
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

    const row = await t.run(async (ctx) => ctx.db.get(result.id)) as Doc<"finance_budget_rules"> | null;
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
      (await t.run(async (ctx) => ctx.db.get(created.id)) as Doc<"finance_budget_rules"> | null)?.monthOfYear,
    ).toBe(3);

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId: created.id,
      monthOfYear: 10,
    });

    expect(
      (await t.run(async (ctx) => ctx.db.get(created.id)) as Doc<"finance_budget_rules"> | null)?.monthOfYear,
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

    const augustRow = await t.run(async (ctx) => ctx.db.get(august.id)) as Doc<"finance_budget_rules"> | null;
    const marchRow = await t.run(async (ctx) => ctx.db.get(march.id)) as Doc<"finance_budget_rules"> | null;    expect(augustRow?.monthOfYear).toBe(8);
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

describe("archiveBudgetRuleFromMonth (detach / detonate)", () => {
  // Regression: the previous behaviour was to call `archiveBudgetRule`,
  // which wiped the rule for every month. The user complained that
  // deleting "the August budget" also zeroed June and July's
  // historical display. The new mutation detaches the rule at the
  // requested month: past months are frozen as individual one_month
  // rules (preserving the historical amount), the from-month becomes
  // a one_month rule with the requested amount (default 0 = the
  // deletion), and the original is archived. Future months are NOT
  // auto-created — the user creates a new rule if they want one.

  async function insertFixedRule(
    t: ReturnType<typeof convexTest>,
    args: {
      userId: Id<"users">;
      categoryId: Id<"finance_categories">;
      amount: number;
      frequency?: "monthly" | "yearly" | "weekly" | "daily" | "semiMonthly" | "intervalMonths" | "intervalYears";
      monthOfYear?: number;
      createdAt: number;
    },
  ): Promise<Id<"finance_budget_rules">> {
    return t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: args.userId,
        categoryId: args.categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: args.amount,
        ...(args.frequency ? { frequency: args.frequency } : {}),
        ...(args.monthOfYear !== undefined ? { monthOfYear: args.monthOfYear } : {}),
        isActive: true,
        isDeleted: false,
        createdAt: args.createdAt,
        updatedAt: args.createdAt,
      }),
    );
  }

  it("detonates a monthly rule: freezes 5 past months at 100, current month at 0, archives original", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Rule created in March 2026, monthly 100 EUR.
    const createdAt = Date.UTC(2026, 2, 15); // Mar 15
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt,
    });

    const result = await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId, fromMonthKey: "2026-08" },
    );
    expect(result).toEqual({ ok: true, detached: true, pastPreserved: 5 });

    // Original is archived.
    const original = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(original?.isDeleted).toBe(true);
    expect(original?.isActive).toBe(false);

    // Five past one_month rules (March-July 2026) at 100 EUR.
    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const oneMonthRules = allRules.filter(
      (r) => r.kind === "one_month" && r.categoryId === categoryId,
    );
    expect(oneMonthRules).toHaveLength(6);
    const byMonth = new Map(oneMonthRules.map((r) => [r.monthKey!, r]));
    for (const m of ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]) {
      expect(byMonth.get(m)?.amount).toBe(100);
    }
    expect(byMonth.get("2026-08")?.amount).toBe(0);
  });

  it("detonates a yearly rule: freezes 2 past Augusts at 100, current August at 0", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Yearly rule: 100 EUR in August, created in August 2024.
    const createdAt = Date.UTC(2024, 7, 15); // Aug 15, 2024
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "yearly",
      monthOfYear: 8,
      createdAt,
    });

    const result = await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId, fromMonthKey: "2026-08" },
    );
    expect(result).toEqual({ ok: true, detached: true, pastPreserved: 2 });

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const oneMonthRules = allRules.filter(
      (r) => r.kind === "one_month" && r.categoryId === categoryId,
    );
    expect(oneMonthRules).toHaveLength(3);
    const byMonth = new Map(oneMonthRules.map((r) => [r.monthKey!, r]));
    expect(byMonth.get("2024-08")?.amount).toBe(100);
    expect(byMonth.get("2025-08")?.amount).toBe(100);
    expect(byMonth.get("2026-08")?.amount).toBe(0);
  });

  it("respects fromAmount: the from-month gets the requested amount, not 0", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const createdAt = Date.UTC(2026, 2, 15);
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt,
    });

    await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId, fromMonthKey: "2026-08", fromAmount: 25 },
    );

    const oneMonthRules = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .filter((q) => q.eq(q.field("kind"), "one_month"))
        .collect(),
    );
    const fromRule = oneMonthRules.find((r) => r.monthKey === "2026-08");
    expect(fromRule?.amount).toBe(25);
  });

  it("a one_month rule passed in: just archives (no detonation)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const oneMonthId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "expense",
        kind: "one_month",
        amount: 80,
        monthKey: "2026-08",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 7, 1),
        updatedAt: Date.UTC(2026, 7, 1),
      }),
    );

    const result = await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId: oneMonthId, fromMonthKey: "2026-08" },
    );
    expect(result).toEqual({ ok: true, detached: false });

    const after = await t.run(async (ctx) => ctx.db.get(oneMonthId)) as Doc<"finance_budget_rules"> | null;
    expect(after?.isDeleted).toBe(true);
    expect(after?.isActive).toBe(false);
    // No NEW one_month rules were created (the original is
    // still there but archived, so filter by isActive).
    const allActive = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").filter((q) => q.eq(q.field("isActive"), true)).collect(),
    );
    expect(allActive.filter((r) => r.kind === "one_month")).toHaveLength(0);
  });

  it("a goal rule: rejects (timeline-driven)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Insert the goal row directly (avoids the createGoal
    // validator's name/pillar coupling) and link the rule to
    // it. The detonation only inspects the rule's kind, not
    // the goal's contents.
    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId,
        categoryId,
        name: "Fondo de emergencia",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 0, 1),
        updatedAt: Date.UTC(2026, 0, 1),
      }),
    );

    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "savings",
        kind: "goal",
        goalId,
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 0, 1),
        updatedAt: Date.UTC(2026, 0, 1),
      }),
    );

    await expect(
      asUser.mutation(api.finance.budgetRules.archiveBudgetRuleFromMonth, {
        ruleId,
        fromMonthKey: "2026-08",
      }),
    ).rejects.toThrow(/meta/i);
  });

  it("rejects when a one_month rule already exists for a conflicting month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const createdAt = Date.UTC(2026, 2, 15);
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt,
    });

    // A pre-existing one_month rule for June — would conflict.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "expense",
        kind: "one_month",
        amount: 50,
        monthKey: "2026-06",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 5, 1),
        updatedAt: Date.UTC(2026, 5, 1),
      }),
    );

    await expect(
      asUser.mutation(api.finance.budgetRules.archiveBudgetRuleFromMonth, {
        ruleId,
        fromMonthKey: "2026-08",
      }),
    ).rejects.toThrow(/archívala primero/i);
  });

  it("rejects when fromMonthKey is before the rule's createdAt month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const createdAt = Date.UTC(2026, 5, 15); // June 15, 2026
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt,
    });

    await expect(
      asUser.mutation(api.finance.budgetRules.archiveBudgetRuleFromMonth, {
        ruleId,
        fromMonthKey: "2026-05", // before the rule was created
      }),
    ).rejects.toThrow(/anterior/i);
  });

  it("rejects malformed monthKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt: Date.UTC(2026, 2, 15),
    });

    await expect(
      asUser.mutation(api.finance.budgetRules.archiveBudgetRuleFromMonth, {
        ruleId,
        fromMonthKey: "2026-13",
      }),
    ).rejects.toThrow(/monthKey inválido/i);
  });

  it("caps past preservation at 60 months for very old rules", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Created in 2020, detaching in 2026 = 72 months of history.
    const createdAt = Date.UTC(2020, 0, 15);
    const ruleId = await insertFixedRule(t, {
      userId,
      categoryId,
      amount: 100,
      frequency: "monthly",
      createdAt,
    });

    const result = await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId, fromMonthKey: "2026-08" },
    );
    expect(result.pastPreserved).toBe(60);

    const oneMonthRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").filter((q) => q.eq(q.field("kind"), "one_month")).collect(),
    );
    expect(oneMonthRules).toHaveLength(61); // 60 past + 1 current
  });
});

describe("setBudgetForMonth (year-grid cell edit)", () => {
  it("creates a one_month rule when none exists for the (user, category, pillar, monthKey)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const { ruleId, created } = await asUser.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId,
        monthKey: "2026-08",
        pillar: "expense",
        amount: 150,
      },
    );

    expect(created).toBe(true);

    const rule = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(rule?.kind).toBe("one_month");
    expect(rule?.amount).toBe(150);
    expect(rule?.monthKey).toBe("2026-08");
    expect(rule?.pillar).toBe("expense");
    expect(rule?.categoryId).toBe(categoryId);
    expect(rule?.isActive).toBe(true);
    expect(rule?.isDeleted).toBe(false);
  });

  it("updates the existing one_month rule instead of creating a duplicate (idempotency)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const first = await asUser.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId,
        monthKey: "2026-08",
        pillar: "expense",
        amount: 100,
      },
    );
    expect(first.created).toBe(true);

    const second = await asUser.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId,
        monthKey: "2026-08",
        pillar: "expense",
        amount: 200,
      },
    );
    expect(second.created).toBe(false);
    expect(second.ruleId).toBe(first.ruleId);

    const rule = await t.run(async (ctx) => ctx.db.get(second.ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(rule?.amount).toBe(200);

    // Only one one_month rule should exist for this combination.
    const all = await t.run(async (ctx) =>
      ctx.db
        .query("finance_budget_rules")
        .filter((q) => q.eq(q.field("kind"), "one_month"))
        .collect(),
    );
    expect(all).toHaveLength(1);
  });

  it("allows 0 as the amount (a 'set to zero' is valid)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const { ruleId } = await asUser.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId,
        monthKey: "2026-08",
        pillar: "expense",
        amount: 0,
      },
    );

    const rule = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(rule?.amount).toBe(0);
  });

  it("rejects a negative amount", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.setBudgetForMonth, {
        categoryId,
        monthKey: "2026-08",
        pillar: "expense",
        amount: -50,
      }),
    ).rejects.toThrow();
  });

  it("rejects a malformed monthKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.setBudgetForMonth, {
        categoryId,
        monthKey: "2026-13",
        pillar: "expense",
        amount: 100,
      }),
    ).rejects.toThrow();
  });

  it("rejects savings/investment pillars (one_month only applies to income/expense)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.budgetRules.setBudgetForMonth, {
        categoryId,
        monthKey: "2026-08",
        pillar: "savings",
        amount: 100,
      }),
    ).rejects.toThrow();
  });

  it("preserves an existing recurring rule on the same category (cell edit does not touch it)", async () => {
    // The cell edit semantic is: add/update a one_month
    // override. The existing recurring rule (if any)
    // remains untouched — the engine's `planned` for the
    // target month picks the one_month amount over the
    // recurring, and other months still see the recurring.
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Create a monthly 100 EUR recurring on the category.
    const recurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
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

    // Cell edit: set August to 200.
    await asUser.mutation(api.finance.budgetRules.setBudgetForMonth, {
      categoryId,
      monthKey: "2026-08",
      pillar: "expense",
      amount: 200,
    });

    // The recurring rule is unchanged.
    const recurring = await t.run(async (ctx) =>
      ctx.db.get(recurringId),
    ) as Doc<"finance_budget_rules"> | null;
    expect(recurring?.amount).toBe(100);
    expect(recurring?.kind).toBe("fixed");
    expect(recurring?.isActive).toBe(true);
  });

  it("lets a grantee with a category-root share grant save a cell edit (the year-grid 'click save and nothing happens' fix)", async () => {
    // Regression: when the owner shares a category with the grantee,
    // the grantee could see the owner's budget in the year grid
    // and open the inline cell editor, but clicking save threw
    // "Sin permisos sobre la categoria" inside the mutation
    // (which only allowed the category owner or a group member).
    // The cell's optimistic catch handler swallowed the error
    // and only logged to console, so the UI did "nothing". The
    // mutation now uses `assertUserCanWrite`, which also allows
    // active bilateral grants on the category — the same check
    // `createBudgetRule` / `updateBudgetRule` already use.
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Nómina J",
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
        resourceType: "category",
        resourceId: ownerCategoryId,
        createdAt: 0,
}),
    );

    // Grant the grantee an active budget so setBudgetForMonth accepts
    // the one_month rule.
    const granteeBudgetId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("finance_budgets", {
        userId: granteeId,
        name: "Grantee budget",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      });
      await ctx.db.patch(granteeId, { activeBudgetId: id });
      return id;
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const { ruleId, created } = await asGrantee.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId: ownerCategoryId,
        monthKey: "2026-06",
        pillar: "income",
        amount: 3200,
      },
    );
    expect(created).toBe(true);

    // The new rule is owned by the grantee (not the owner) — the
    // grantee is expressing their own one_month override on a
    // shared category, and the engine renders it via the share
    // contract in the owner's view.
    const rule = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(rule?.userId).toBe(granteeId);
    expect(rule?.categoryId).toBe(ownerCategoryId);
    expect(rule?.amount).toBe(3200);
  });

  it("rejects a grantee with no share grant (security boundary)", async () => {
    // The "everything shared in finance should be write enabled"
    // policy means an account-root grant is enough (the share
    // contract cascades account-root to all of the owner's
    // rules). The remaining security boundary is: a user with
    // NO active grant from the owner cannot mutate the owner's
    // rows, even if they happen to know the row's id.
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Private cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // No grant at all between owner and grantee.

    const asGrantee = t.withIdentity({ subject: granteeId });
    await expect(
      asGrantee.mutation(api.finance.budgetRules.setBudgetForMonth, {
        categoryId: ownerCategoryId,
        monthKey: "2026-06",
        pillar: "income",
        amount: 100,
      }),
    ).rejects.toThrow();
  });

  it("lets a grantee with an account-root grant save a cell edit (account-root cascades to all of the owner's rules)", async () => {
    // The "everything shared in finance should be write enabled"
    // policy. An account-root grant surfaces all of the owner's
    // budget rules via the share contract's `listBudgetRulesByCategoryIds([])`
    // call, so the grantee can also write to any of them.
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Nómina J",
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
        resourceId: accountId,
        createdAt: 0,
}),
    );

    // Grant the grantee an active budget so setBudgetForMonth accepts
    // the one_month rule.
    const granteeBudgetId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("finance_budgets", {
        userId: granteeId,
        name: "Grantee budget",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      });
      await ctx.db.patch(granteeId, { activeBudgetId: id });
      return id;
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const { ruleId, created } = await asGrantee.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId: ownerCategoryId,
        monthKey: "2026-06",
        pillar: "income",
        amount: 3500,
      },
    );
    expect(created).toBe(true);
    expect(ruleId).toBeTruthy();
  });

  it("lets a grantee with a grant on a parent category save a cell edit on a child category (category-root cascades depth 1)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const parentCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Ingresos",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const childCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Nómina J",
        parentId: parentCategoryId,
        parentIds: [parentCategoryId],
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
        resourceType: "category",
        resourceId: parentCategoryId,
        createdAt: 0,
}),
    );

    // Grant the grantee an active budget so setBudgetForMonth accepts
    // the one_month rule.
    const granteeBudgetId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("finance_budgets", {
        userId: granteeId,
        name: "Grantee budget",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      });
      await ctx.db.patch(granteeId, { activeBudgetId: id });
      return id;
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const { ruleId, created } = await asGrantee.mutation(
      api.finance.budgetRules.setBudgetForMonth,
      {
        categoryId: childCategoryId,
        monthKey: "2026-06",
        pillar: "income",
        amount: 3300,
      },
    );
    expect(created).toBe(true);
    expect(ruleId).toBeTruthy();
  });
});

describe("updateBudgetRule (Editar form): shared cascade", () => {
  it("lets a grantee with a category-root grant on the rule's category update the owner's rule (the Editar 'click guardar does nothing' fix)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Nómina J",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: ownerCategoryId,
        pillar: "income",
        kind: "fixed",
        amount: 3100,
        frequency: "monthly",
        isActive: true,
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
        resourceType: "category",
        resourceId: ownerCategoryId,
        createdAt: 0,
}),
    );

    // Sanity: getRuleById now returns the rule to the grantee
    // so the Editar form can pre-fill its fields.
    const asGrantee = t.withIdentity({ subject: granteeId });
    const loaded = await asGrantee.query(
      api.finance.budgetRules.getRuleById,
      { ruleId },
    );
    expect(loaded?.ruleId).toBe(ruleId);
    expect(loaded?.amount).toBe(3100);

    // The save: grantee updates the amount to 3175.34.
    const result = await asGrantee.mutation(
      api.finance.budgetRules.updateBudgetRule,
      { ruleId, amount: 3175.34 },
    );
    expect(result.ok).toBe(true);

    const updated = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(updated?.amount).toBe(3175.34);
    expect(updated?.userId).toBe(ownerId);
  });

  it("lets a grantee with an account-root grant update any of the owner's rules", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Nómina J",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: ownerCategoryId,
        pillar: "income",
        kind: "fixed",
        amount: 3100,
        frequency: "monthly",
        isActive: true,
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
        resourceId: accountId,
        createdAt: 0,
}),
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const result = await asGrantee.mutation(
      api.finance.budgetRules.updateBudgetRule,
      { ruleId, amount: 3500 },
    );
    expect(result.ok).toBe(true);

    const updated = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(updated?.amount).toBe(3500);
  });

  it("rejects a grantee with no share grant (security boundary)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const ownerCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Private cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: ownerCategoryId,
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

    const asGrantee = t.withIdentity({ subject: granteeId });
    // No grant at all between owner and grantee.
    await expect(
      asGrantee.mutation(api.finance.budgetRules.updateBudgetRule, {
        ruleId,
        amount: 999,
      }),
    ).rejects.toThrow();
    // And getRuleById returns null.
    const loaded = await asGrantee.query(
      api.finance.budgetRules.getRuleById,
      { ruleId },
    );
    expect(loaded).toBeNull();
  });
});

describe("updateBudgetRule: freeze past months on amount change", () => {
  it("does not freeze when the amount is unchanged", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const createdAt = Date.UTC(2026, 0, 1); // Jan 2026
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 100, // same
    });

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(allRules).toHaveLength(1);
    expect(allRules[0].kind).toBe("fixed");
    expect(allRules[0].amount).toBe(100);
  });

  it("freezes past months with the old amount when a fixed rule amount increases", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const createdAt = Date.UTC(2026, 0, 1); // Jan 2026
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    const fixedRule = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(fixedRule?.amount).toBe(200);
    expect(fixedRule?.kind).toBe("fixed");

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const oneMonths = allRules.filter((r) => r.kind === "one_month");
    expect(oneMonths).toHaveLength(5);
    const monthKeys = oneMonths.map((r) => r.monthKey!).sort();
    expect(monthKeys).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05",
    ]);
    for (const m of oneMonths) {
      expect(m.amount).toBe(100);
      expect(m.categoryId).toBe(categoryId);
      expect(m.pillar).toBe("expense");
      expect(m.budgetId).toBe(budgetId);
    }
  });

  it("freezes past months when amount decreases", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const createdAt = Date.UTC(2026, 0, 1);
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "income",
        kind: "fixed",
        amount: 3000,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 2500,
      freezeUpToKey: "2026-04",
    });

    const fixedRule = await t.run(async (ctx) => ctx.db.get(ruleId)) as Doc<"finance_budget_rules"> | null;
    expect(fixedRule?.amount).toBe(2500);

    const oneMonths = await t.run(async (ctx) =>
      (await ctx.db.query("finance_budget_rules").collect())
        .filter((r: any) => r.kind === "one_month"),
    );
    expect(oneMonths).toHaveLength(3);
    const keys = oneMonths.map((r) => r.monthKey!).sort();
    expect(keys).toEqual(["2026-01", "2026-02", "2026-03"]);
    for (const m of oneMonths) expect(m.amount).toBe(3000);
  });

  it("does not freeze for a one_month rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "one_month",
        amount: 100,
        monthKey: "2026-04",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 3, 1),
        updatedAt: Date.UTC(2026, 3, 1),
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(allRules).toHaveLength(1);
    expect(allRules[0].amount).toBe(200);
    expect(allRules[0].kind).toBe("one_month");
  });

  it("skips months that already have a one_month override", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const createdAt = Date.UTC(2026, 0, 1);
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );
    // Create a manual one_month override for March
    const existingMonthKey = "2026-03";
    const existingOverrideId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "one_month",
        amount: 999,
        monthKey: existingMonthKey,
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 2, 1),
        updatedAt: Date.UTC(2026, 2, 1),
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    // The manual override should still be 999
    const override = await t.run(async (ctx) => ctx.db.get(existingOverrideId)) as Doc<"finance_budget_rules"> | null;
    expect(override?.amount).toBe(999);

    // Other past months should have one_month rules with the old amount (100)
    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const frozen = allRules.filter(
      (r) => r.kind === "one_month" && r._id !== existingOverrideId,
    );
    expect(frozen).toHaveLength(4);
    const monthKeys = frozen.map((r) => r.monthKey!).sort();
    expect(monthKeys).toEqual([
      "2026-01", "2026-02", "2026-04", "2026-05",
    ]);
    for (const f of frozen) expect(f.amount).toBe(100);
  });

  it("does not affect rules for other categories", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId: catA, budgetId } = await setup(t);
    const catB = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Transporte",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asUser = t.withIdentity({ subject: userId });
    const createdAt = Date.UTC(2026, 0, 1);
    const ruleA = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catA,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );
    const ruleB = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catB,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt: createdAt,
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId: ruleA,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    // ruleB should be untouched
    const b = await t.run(async (ctx) => ctx.db.get(ruleB)) as Doc<"finance_budget_rules"> | null;
    expect(b?.amount).toBe(50);

    // Frozen one_month rules should only be for catA
    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const frozen = allRules.filter((r) => r.kind === "one_month");
    for (const f of frozen) expect(f.categoryId).toBe(catA);
  });

  it("creates no one_month rules when the rule starts after the boundary", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 6, 1), // July 2026
        updatedAt: Date.UTC(2026, 6, 1),
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    expect(allRules).toHaveLength(1);
    expect(allRules[0].amount).toBe(200);
  });

  it("caps frozen months at MAX_PAST_MONTHS_TO_PRESERVE (60)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2015, 0, 1), // Jan 2015 — very old
        updatedAt: Date.UTC(2015, 0, 1),
      }),
    );

    await asUser.mutation(api.finance.budgetRules.updateBudgetRule, {
      ruleId,
      amount: 200,
      freezeUpToKey: "2026-06",
    });

    const allRules = await t.run(async (ctx) =>
      ctx.db.query("finance_budget_rules").collect(),
    );
    const frozen = allRules.filter((r) => r.kind === "one_month");
    expect(frozen.length).toBeLessThanOrEqual(60);
    // Should have exactly 60, sorted descending — the most recent 60 months
    expect(frozen).toHaveLength(60);
    const keys = frozen.map((r) => r.monthKey!).sort();
    // The 60 months before 2026-06 = 2021-06 through 2026-05
    expect(keys[0]).toBe("2021-06");
    expect(keys[keys.length - 1]).toBe("2026-05");
  });
});
