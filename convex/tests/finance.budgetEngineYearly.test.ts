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
  budgetId: Id<"finance_budgets">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Anual",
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
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const budgetId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("finance_budgets", {
      userId,
      name: "Test budget",
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(userId, { activeBudgetId: id });
    return id;
  });
  return { userId, categoryId, accountId, budgetId };
}

describe("getPillarBubbleView — yearly rule active-months guard", () => {
  it("shows 1200 in January (active month), 0 in February and March", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    // Insert a yearly budget rule: amount 1200, monthOfYear 1 (January)
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 1200,
        frequency: "yearly",
        monthOfYear: 1,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // January: active month → planned = 1200
    const jan = await asUser.query(api.finance.budgetEngine.getPillarBubbleView, {
      monthKey: "2026-01",
      scope: "personal",
    });
    const janRow = jan.rows.find((r: any) => r.pillar === "expense" && !r.isContainer);
    console.log("January (active month):");
    console.log(`  row exists: ${!!janRow}`);
    console.log(`  row.planned: ${janRow?.planned}`);
    console.log(`  totalsByPillar.expense.planned: ${jan.totalsByPillar.expense.planned}`);
    expect(janRow).toBeTruthy();
    expect(janRow!.planned).toBe(1200);
    expect(jan.totalsByPillar.expense.planned).toBe(1200);

    // February: inactive month → planned = 0 (rule suppressed for this month)
    const feb = await asUser.query(api.finance.budgetEngine.getPillarBubbleView, {
      monthKey: "2026-02",
      scope: "personal",
    });
    const febRow = feb.rows.find((r: any) => r.pillar === "expense" && !r.isContainer);
    console.log("February (inactive month):");
    console.log(`  row exists: ${!!febRow}`);
    console.log(`  totalsByPillar.expense.planned: ${feb.totalsByPillar.expense.planned}`);
    // Row is suppressed (planned=0, realized=0, pending=0 → not included in rows array)
    // This is pre-existing behavior, not a bug from the fix.
    expect(febRow).toBeFalsy();
    // But totalsByPillar always exists and is definite (number, not undefined)
    expect(feb.totalsByPillar.expense.planned).toBe(0);

    // March: inactive month → planned = 0
    const mar = await asUser.query(api.finance.budgetEngine.getPillarBubbleView, {
      monthKey: "2026-03",
      scope: "personal",
    });
    const marRow = mar.rows.find((r: any) => r.pillar === "expense" && !r.isContainer);
    console.log("March (inactive month):");
    console.log(`  row exists: ${!!marRow}`);
    console.log(`  totalsByPillar.expense.planned: ${mar.totalsByPillar.expense.planned}`);
    expect(marRow).toBeFalsy();
    expect(mar.totalsByPillar.expense.planned).toBe(0);
  });

  it("shows full amount in active month even with realized transactions", async () => {
    const t = convexTest({ schema, modules });
    const { userId, categoryId, accountId, budgetId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 1200,
        frequency: "yearly",
        monthOfYear: 1,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Add a transaction in January
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId,
        amount: 50,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-01-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const jan = await asUser.query(api.finance.budgetEngine.getPillarBubbleView, {
      monthKey: "2026-01",
      scope: "personal",
    });
    const janRow = jan.rows.find((r: any) => r.pillar === "expense" && !r.isContainer);
    expect(janRow).toBeTruthy();
    expect(janRow!.planned).toBe(1200);
    expect(janRow!.realized).toBe(-50); // expenses are negative
  });
});
