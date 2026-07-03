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
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Groceries",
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
  return { userId, accountId, categoryId };
}

describe("dashboard exclusion (excludeFromBudget)", () => {
  it("excluded transactions are not counted in summary.expense", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        dayKey: "2026-07-03",
        occurredAt: Date.parse("2026-07-03T12:00:00Z"),
        excludeFromBudget: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await t
      .withIdentity({ subject: userId })
      .query(api.finance.dashboard.getFinanceDashboardAsOf, {
        dayKey: "2026-07-03",
        scope: "personal",
      });

    expect(dashboard.summary.expense).toBe(0);
  });

  it("normal transactions are counted in summary.expense", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        dayKey: "2026-07-03",
        occurredAt: Date.parse("2026-07-03T12:00:00Z"),
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await t
      .withIdentity({ subject: userId })
      .query(api.finance.dashboard.getFinanceDashboardAsOf, {
        dayKey: "2026-07-03",
        scope: "personal",
      });

    expect(dashboard.summary.expense).toBe(100);
  });

  it("excluded transactions are not counted in todayExpenses or selectedDayExpenses", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        dayKey: "2026-07-03",
        occurredAt: Date.parse("2026-07-03T12:00:00Z"),
        excludeFromBudget: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const dashboard = await t
      .withIdentity({ subject: userId })
      .query(api.finance.dashboard.getFinanceDashboardAsOf, {
        dayKey: "2026-07-03",
        scope: "personal",
      });

    expect(dashboard.todayExpenses).toBe(0);
    expect(dashboard.selectedDayExpenses).toBe(0);
  });
});
