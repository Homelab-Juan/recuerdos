/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { enumerateMonths, shiftMonth } from "../finance/monthKeys";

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
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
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
  return { userId, accountId };
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    name: string;
    parentId?: Id<"finance_categories">;
    color?: string;
  },
): Promise<Id<"finance_categories">> {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: args.name,
      ...(args.parentId ? { parentIds: [args.parentId], parentId: args.parentId } : {}),
      ...(args.color ? { color: args.color } : {}),
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("getBudgetTreeForYear", () => {
  it("returns an empty grid when no categories exist", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "personal",
      });

    expect(result.year).toBe(2026);
    expect(result.months).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
    ]);
    for (const m of result.months) {
      expect(result.byMonth[m].nodes).toEqual([]);
      expect(result.byMonth[m].monthKey).toBe(m);
    }
  });

  it("projects a monthly fixed rule across all 12 months", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Gasolina" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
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

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "personal",
      });

    for (const m of result.months) {
      const node = result.byMonth[m].byCategoryId[catId];
      expect(node?.planned).toBe(100);
    }
  });

  it("projects a yearly rule only into its target month (monthOfYear: 8)", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Seguro coche" });

    // Yearly: 500 EUR in August. The `monthOfYear` field is set
    // explicitly (the form-driven path); the engine honours it
    // and ignores `createdAt`'s month.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 500,
        frequency: "yearly",
        monthOfYear: 8,
        isActive: true,
        isDeleted: false,
        // createdAt is January — the engine must prefer monthOfYear.
        createdAt: Date.UTC(2026, 0, 1),
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "personal",
      });

    for (const m of result.months) {
      const node = result.byMonth[m].byCategoryId[catId];
      const expected = m === "2026-08" ? 500 : 0;
      expect(node?.planned).toBe(expected);
    }
  });

  it("falls back to createdAt's month when a yearly rule has no monthOfYear (legacy)", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Seguro legacy" });

    // Legacy yearly rule: no `monthOfYear` field. Should fall
    // back to createdAt's month (March).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        frequency: "yearly",
        isActive: true,
        isDeleted: false,
        createdAt: Date.UTC(2026, 2, 15), // March
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "personal",
      });

    for (const m of result.months) {
      const node = result.byMonth[m].byCategoryId[catId];
      const expected = m === "2026-03" ? 200 : 0;
      expect(node?.planned).toBe(expected);
    }
  });

  it("projects a one_month rule into its anchored month only", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Regalo" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "one_month",
        amount: 75,
        monthKey: "2026-12",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "personal",
      });

    for (const m of result.months) {
      const node = result.byMonth[m].byCategoryId[catId];
      const expected = m === "2026-12" ? 75 : 0;
      expect(node?.planned).toBe(expected);
    }
  });

  it("parity: getBudgetTreeForYear matches getBudgetTree for every month in the year", async () => {
    // The year query and the per-month query share the same
    // buildTreeForMonth kernel. This test asserts that
    // numerically: for every (category, month), the per-month
    // query and the year query return the same `planned`.
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const nominaId = await insertCategory(t, { userId, name: "Nomina" });
    const gasolinaId = await insertCategory(t, { userId, name: "Gasolina" });
    const regaloId = await insertCategory(t, { userId, name: "Regalo" });

    // Monthly income rule.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: nominaId,
        pillar: "income",
        kind: "fixed",
        amount: 3200,
        frequency: "monthly",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Monthly expense rule.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: gasolinaId,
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
    // One-month override for August on Regalo.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: regaloId,
        pillar: "expense",
        kind: "one_month",
        amount: 50,
        monthKey: "2026-08",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Realized transactions spread across the year.
    const sampleDays = [
      { cat: nominaId, day: "2026-03-30", amount: 3200 },
      { cat: nominaId, day: "2026-09-30", amount: 3200 },
      { cat: gasolinaId, day: "2026-05-10", amount: 80 },
      { cat: gasolinaId, day: "2026-11-10", amount: 90 },
    ];
    for (const s of sampleDays) {
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId,
          accountId,
          categoryId: s.cat,
          amount: s.amount,
          kind: s.cat === nominaId ? "income" : "expense",
          pillar: s.cat === nominaId ? "income" : "expense",
          dayKey: s.day,
          occurredAt: 0,
          source: "manual",
          createdAt: 0,
          updatedAt: 0,
        }),
      );
    }

    const year = 2026;
    const yearResult = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year,
        scope: "personal",
      });

    for (const monthKey of yearResult.months) {
      const monthResult = await t
        .withIdentity({ subject: userId })
        .query(api.finance.budgetTree.getBudgetTree, {
          monthKey,
          scope: "personal",
        });
      const yearMonth = yearResult.byMonth[monthKey];
      // Compare node-by-node (planned and realized).
      for (const catId of [nominaId, gasolinaId, regaloId]) {
        const a = monthResult.byCategoryId[catId];
        const b = yearMonth.byCategoryId[catId];
        if (a === undefined && b === undefined) continue;
        expect(b?.planned).toBe(a?.planned);
        expect(b?.realized).toBe(a?.realized);
        expect(b?.isContainer).toBe(a?.isContainer);
      }
    }
  });
});

describe("monthKeys helpers (shared by getBudgetTreeForYear + getYearlyLoansProjection)", () => {
  it("enumerateMonths returns 12 months for a year", () => {
    const months = enumerateMonths("2026-01", "2027-01");
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-01");
    expect(months[11]).toBe("2026-12");
  });

  it("enumerateMonths handles year boundaries", () => {
    const months = enumerateMonths("2025-11", "2026-02");
    expect(months).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("shiftMonth moves forward and backward across year boundaries", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-06", 6)).toBe("2026-12");
    expect(shiftMonth("2026-06", -6)).toBe("2025-12");
  });
});
