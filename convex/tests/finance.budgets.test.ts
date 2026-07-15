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

describe("finance/budgets: listBudgets", () => {
  it("returns the user's own non-deleted budgets, sorted by createdAt", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);

    const second = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Vacaciones",
        isDeleted: false,
        createdAt: 200,
        updatedAt: 200,
      }),
    );
    const first = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Mi presupuesto",
        isDeleted: false,
        createdAt: 100,
        updatedAt: 100,
      }),
    );
    const deleted = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Archivado",
        isDeleted: true,
        createdAt: 50,
        updatedAt: 50,
      }),
    );
    void second;
    void first;
    void deleted;

    const asUser = t.withIdentity({ subject: userId });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(2);
    expect(rows.map((r: any) => r.name)).toEqual(["Mi presupuesto", "Vacaciones"]);
  });

  it("returns an empty list when the user has no budgets", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows).toEqual([]);
  });

  it("only returns the caller's own budgets (not another user's)", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: alice,
        name: "Alice's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    const asAlice = t.withIdentity({ subject: alice });
    const rows = await asAlice.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Alice's");
  });

  it("requires authentication", async () => {
    const t = convexTest({ schema, modules });
    await expect(
      t.query(api.finance.budgets.listBudgets, {}),
    ).rejects.toThrow();
  });
});

describe("finance/budgets: getActiveBudget", () => {
  it("returns null when no active is set", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const budget = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(budget).toBeNull();
  });

  it("returns the user's active budget when set", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const budgetId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Mi presupuesto",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(userId, { activeBudgetId: budgetId });
    });
    const asUser = t.withIdentity({ subject: userId });
    const budget = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(budget).not.toBeNull();
    expect(budget!._id).toBe(budgetId);
  });

  it("returns null when the active budget is soft-deleted", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const budgetId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Archived",
        isDeleted: true,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(userId, { activeBudgetId: budgetId });
    });
    const asUser = t.withIdentity({ subject: userId });
    expect(
      await asUser.query(api.finance.budgets.getActiveBudget, {}),
    ).toBeNull();
  });

  it("returns null when the active budget belongs to another user (paranoid check)", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);
    const bobsBudget = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(alice, { activeBudgetId: bobsBudget });
    });
    const asAlice = t.withIdentity({ subject: alice });
    expect(
      await asAlice.query(api.finance.budgets.getActiveBudget, {}),
    ).toBeNull();
  });
});

describe("finance/budgets: createBudget", () => {
  it("creates a budget owned by the caller", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Mi presupuesto",
    });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]._id).toBe(id);
    expect(rows[0].userId).toBe(userId);
    expect(rows[0].name).toBe("Mi presupuesto");
    expect(rows[0].isDeleted).toBe(false);
  });

  it("trims whitespace from the name", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.createBudget, {
      name: "  Vacaciones 2026  ",
    });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows[0].name).toBe("Vacaciones 2026");
  });

  it("rejects an empty name", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    await expect(
      asUser.mutation(api.finance.budgets.createBudget, { name: "   " }),
    ).rejects.toThrow(/no puede estar vacío/);
  });

  it("rejects a name over 80 characters", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    await expect(
      asUser.mutation(api.finance.budgets.createBudget, {
        name: "x".repeat(81),
      }),
    ).rejects.toThrow(/demasiado largo/);
  });

  it("auto-sets the new budget as active when the user has no active", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Mi presupuesto",
    });
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active!._id).toBe(id);
  });

  it("does NOT change the active when the user already has one", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const first = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "First",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(userId, { activeBudgetId: first });
    });
    const asUser = t.withIdentity({ subject: userId });
    await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Second",
    });
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active!._id).toBe(first);
  });
});

describe("finance/budgets: updateBudget", () => {
  it("renames a budget the caller owns", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Original",
    });
    await asUser.mutation(api.finance.budgets.updateBudget, {
      budgetId: id,
      name: "Renombrado",
    });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows[0].name).toBe("Renombrado");
  });

  it("rejects renaming another user's budget", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);
    const bobs = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const asAlice = t.withIdentity({ subject: alice });
    await expect(
      asAlice.mutation(api.finance.budgets.updateBudget, {
        budgetId: bobs,
        name: "Hacked",
      }),
    ).rejects.toThrow(/Sin acceso/);
  });

  it("rejects an empty name", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Original",
    });
    await expect(
      asUser.mutation(api.finance.budgets.updateBudget, {
        budgetId: id,
        name: "",
      }),
    ).rejects.toThrow(/no puede estar vacío/);
  });
});

describe("finance/budgets: archiveBudget", () => {
  it("soft-deletes a budget the caller owns", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "To archive",
    });
    await asUser.mutation(api.finance.budgets.archiveBudget, { budgetId: id });
    const rows = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(0);
  });

  it("clears the active state when archiving the active budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Active",
    });
    // active is auto-set on create
    await asUser.mutation(api.finance.budgets.archiveBudget, { budgetId: id });
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active).toBeNull();
  });

  it("detaches the budget's rules (sets their budgetId to null)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asUser = t.withIdentity({ subject: userId });
    const budgetId = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "B",
    });
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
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
    await asUser.mutation(api.finance.budgets.archiveBudget, { budgetId });
    const rule = await t.run(async (ctx) => ctx.db.get(ruleId));
    expect(rule).not.toBeNull();
    expect(rule!.budgetId).toBeUndefined();
  });

  it("rejects archiving another user's budget", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);
    const bobs = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const asAlice = t.withIdentity({ subject: alice });
    await expect(
      asAlice.mutation(api.finance.budgets.archiveBudget, { budgetId: bobs }),
    ).rejects.toThrow(/Sin acceso/);
  });
});

describe("finance/budgets: setActiveBudget", () => {
  it("sets the active budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const first = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "First",
    });
    const second = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Second",
    });
    await asUser.mutation(api.finance.budgets.setActiveBudget, {
      budgetId: second,
    });
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active!._id).toBe(second);
    void first;
  });

  it("is idempotent when setting the already-active budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Only",
    });
    // Setting the same budget again does not throw.
    await asUser.mutation(api.finance.budgets.setActiveBudget, {
      budgetId: id,
    });
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active!._id).toBe(id);
  });

  it("rejects setting a budget the caller does not own", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);
    const bobs = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const asAlice = t.withIdentity({ subject: alice });
    await expect(
      asAlice.mutation(api.finance.budgets.setActiveBudget, {
        budgetId: bobs,
      }),
    ).rejects.toThrow(/Sin acceso/);
  });
});

describe("finance/budgets: getBudget", () => {
  it("returns the budget when the caller owns it", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Mine",
    });
    const got = await asUser.query(api.finance.budgets.getBudget, {
      budgetId: id,
    });
    expect(got).not.toBeNull();
    expect(got!._id).toBe(id);
  });

  it("returns null when the budget belongs to another user (PR 1: no share yet)", async () => {
    const t = convexTest({ schema, modules });
    const alice = await seedUser(t);
    const bob = await seedUser(t);
    const bobs = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const asAlice = t.withIdentity({ subject: alice });
    expect(
      await asAlice.query(api.finance.budgets.getBudget, { budgetId: bobs }),
    ).toBeNull();
  });

  it("returns null for a soft-deleted budget", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const id = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "Mine",
    });
    await asUser.mutation(api.finance.budgets.archiveBudget, { budgetId: id });
    const got = await asUser.query(api.finance.budgets.getBudget, {
      budgetId: id,
    });
    expect(got).toBeNull();
  });
});

describe("finance/budgets: devWipeAllFinanceData", () => {
  it("refuses to run without the right confirmToken", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    await expect(
      asUser.mutation(api.finance.budgets.devWipeAllFinanceData, {
        confirmToken: "wrong",
      }),
    ).rejects.toThrow(/destructive operation/);
  });

  it("deletes every finance row and resets users.activeBudgetId when given the right token", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    // Seed a budget + a category + a rule tied to that budget.
    const budgetId = await asUser.mutation(api.finance.budgets.createBudget, {
      name: "To wipe",
    });
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 10,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const before = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(before).toHaveLength(1);
    // Wipe.
    const result = await asUser.mutation(
      api.finance.budgets.devWipeAllFinanceData,
      { confirmToken: "DELETE_ALL_FINANCE_DATA" },
    );
    expect(result.deleted["finance_budgets"]).toBe(1);
    expect(result.deleted["finance_budget_rules"]).toBe(1);
    expect(result.deleted["finance_categories"]).toBe(1);
    // After wipe: listBudgets returns empty, getActiveBudget is null.
    const after = await asUser.query(api.finance.budgets.listBudgets, {});
    expect(after).toEqual([]);
    const active = await asUser.query(api.finance.budgets.getActiveBudget, {});
    expect(active).toBeNull();
  });
});
