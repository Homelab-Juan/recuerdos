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
  accountId: Id<"finance_accounts">;
  savingsAccountId: Id<"finance_accounts">;
  budgetId: Id<"finance_budgets">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Alquiler",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const accountId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const savingsAccountId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Savings",
      type: "savings",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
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
  return { userId, categoryId, accountId, savingsAccountId, budgetId };
}

async function asUser(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
) {
  return t.withIdentity({ subject: userId });
}

describe("presupuesto engine (PR 3)", () => {
  it("returns an empty view when no rules exist", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });

    expect(result.rows).toEqual([]);
    expect(result.totalsByPillar.income.planned).toBe(0);
    expect(result.totalsByPillar.expense.planned).toBe(0);
  });

  it("computes planned/realized/pending for a fixed expense rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId } = await setup(t);

    // Insert a fixed expense rule of 450/month
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 450,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // And an executed transaction of 200 this month
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId,
        amount: 200,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-05",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const row = result.rows.find((r) => r.pillar === "expense" && !r.isContainer);
    expect(row).toBeTruthy();
    expect(row!.planned).toBe(450);
    expect(row!.realized).toBe(-200); // expenses are negative
    expect(result.totalsByPillar.expense.planned).toBe(450);
    expect(result.totalsByPillar.expense.realized).toBe(-200);
  });

  it("computes realized for a goal rule via signed goalAllocations", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId, savingsAccountId } = await setup(t);

    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId,
        name: "Vacaciones",
        pillar: "savings",
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2026-12-01",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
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
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Transfer with a positive allocation of 100 and a negative
    // allocation of 30 on a different rule (in the same array, summing
    // to 70 net). The engine should see realized=70.
    const otherRuleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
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

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        toAccountId: savingsAccountId,
        amount: 70,
        kind: "transfer",
        pillar: "savings",
        goalAllocations: [
          { ruleId, amount: 100, order: 0 },
          { ruleId: otherRuleId, amount: -30, order: 1 },
        ],
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });

    // We expect the savings container + two goal rows. The first rule
    // should show realized=100, the second realized=-30.
    const goalRows = result.rows.filter(
      (r) => r.pillar === "savings" && !r.isContainer,
    );
    expect(goalRows).toHaveLength(2);
    const sum = goalRows.reduce((s, r) => s + r.realized, 0);
    expect(sum).toBe(70);
  });

  it("surfaces a shared rule owned by another user with isShared + ownerId", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: grant the grantee an active budget.
    await t.run(async (ctx) => {
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Shared cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner account",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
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
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: granteeId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "shared",
      });

    const sharedRow = result.rows.find(
      (r) => r.pillar === "expense" && !r.isContainer && r.isShared,
    );
    expect(sharedRow).toBeTruthy();
    expect(sharedRow!.ownerId).toBe(ownerId);
    expect(sharedRow!.planned).toBe(200);
  });

  it("only counts a one_month rule in its anchored monthKey", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await asUser.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId,
      pillar: "expense",
      kind: "one_month",
      amount: 80,
      monthKey: "2026-06",
    });

    const june = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const juneRow = june.rows.find(
      (r) => r.pillar === "expense" && !r.isContainer,
    );
    expect(juneRow?.planned).toBe(80);

    const july = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-07",
        scope: "personal",
      });
    const julyExpenseRows = july.rows.filter(
      (r) => r.pillar === "expense" && !r.isContainer,
    );
    expect(julyExpenseRows).toHaveLength(0);
  });

  it("emits a synthetic parent row aggregating child rules", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId: _unused, accountId } = await setup(t);

    const parentId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Coche",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const gasolinaId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Gasolina",
        parentIds: [parentId],
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const itvId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "ITV",
        parentIds: [parentId],
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    void _unused;

    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId: gasolinaId,
      pillar: "expense",
      kind: "fixed",
      amount: 100,
      frequency: "monthly",
    });
    await asUser.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId: itvId,
      pillar: "expense",
      kind: "fixed",
      amount: 50,
      frequency: "yearly",
    });
    // Add a transaction on Gasolina so realized is non-zero.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: gasolinaId,
        amount: 40,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const view = await t
      .withIdentity({ subject: userId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const parentRow = view.rows.find(
      (r) => r.isContainer && r.categoryId === parentId,
    );
    expect(parentRow).toBeTruthy();
    expect(parentRow?.name).toBe("Coche");
    // planned: gasolina 100 (monthly) + itv 50/12 (yearly) ≈ 104.16
    expect(parentRow!.planned).toBeGreaterThan(100);
    // realized: -40 from the gasolina transaction
    expect(parentRow!.realized).toBe(-40);
  });
});

// ── Shared scope: dedup regression (3 100 € rule appeared as 21 700 €) ─────
//
// Mirrors the year-grid regression in `finance.budgetTreeYear.test.ts`
// but for the list/cards view of the Presupuesto tab. The list view
// has the same accumulator pattern (rows.push + t.planned += planned
// per shared rule). The pre-fix code multiplied the planned value
// by the number of grant paths the grantee held, just like the year
// grid.

describe("getPillarBubbleView — shared scope dedup", () => {
  it("dedupes a shared rule reached through 3 different grants (3100, not 9300)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: grant the grantee an active budget.
    await t.run(async (ctx) => {
      const gb = await ctx.db.insert("finance_budgets", { userId: granteeId, name: "Grantee budget", isDeleted: false, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(granteeId, { activeBudgetId: gb });
    });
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
    // 3 grants that all reach the same rule via different paths.
    for (const root of [
      { domainId: "finance", entityType: "account", entityId: accountId },
      { domainId: "finance", entityType: "category", entityId: parentCategoryId },
      { domainId: "finance", entityType: "category", entityId: childCategoryId },
    ]) {
      await t.run(async (ctx) =>
        ctx.db.insert("social_share_grants", {
          ownerId,
          granterId: ownerId,
          granteeId,
          root,
          isActive: true,
          grantedAt: 0,
        }),
      );
    }
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: childCategoryId,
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

    const view = await t
      .withIdentity({ subject: granteeId })
      .query(api.finance.presupuestoEngine.getPillarBubbleView, {
        monthKey: "2026-06",
        scope: "shared",
      });

    // The rule is reachable through 3 grants. Pre-fix this would
    // emit 3 rows and add 3100 × 3 = 9300 to income.planned. The
    // fix dedupes by `_id` so exactly one row is emitted.
    const nominaRows = view.rows.filter(
      (r) => !r.isContainer && r.pillar === "income" && r.categoryId === childCategoryId,
    );
    expect(nominaRows).toHaveLength(1);
    expect(nominaRows[0]?.planned).toBe(3100);
    expect(view.totalsByPillar.income.planned).toBe(3100);
  });
});
