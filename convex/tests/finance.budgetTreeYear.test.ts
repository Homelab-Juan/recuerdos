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
  budgetId: Id<"finance_budgets">;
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
  return { userId, accountId, budgetId };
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
      expect(node?.planned).toBe(-100);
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
      const expected = m === "2026-08" ? -500 : 0;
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
      const expected = m === "2026-03" ? -200 : 0;
      expect(node?.planned).toBe(expected);
    }
  });

  it("projects a one_month rule into its anchored month only", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Regalo" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "one_month",
        amount: 75,
        monthKey: "2026-12",
        budgetId,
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
      const expected = m === "2026-12" ? -75 : 0;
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

// ── Shared scope: dedup regression (3 100 € rule appeared as 21 700 €) ─────
//
// Bug: when a grantee has multiple share grants that all resolve to
// the same rule (e.g. one account-root grant + N category-root
// grants on the rule's category tree), `loadSharedFinanceSnapshots`
// produced one snapshot per grant. `collectSharedDocs` flattened
// them without dedup, and the per-category planned accumulator in
// `buildTreeForMonth` summed the rule's monthly amount once per
// occurrence. A 3 100 € monthly rule reached through 7 paths would
// show up as 21 700 € per month in the year grid.
//
// Same class of bug when the grantee shares a group with the owner:
// `loadActiveRules` includes group-scoped rules (so the rule is in
// `data.rules`), AND `loadSharedFinanceSnapshots` includes the same
// rule via the share grant (so it's also in `sharedRules`).

describe("getBudgetTreeForYear — shared scope dedup", () => {
  async function setupSharedFixture(
    t: ReturnType<typeof convexTest>,
  ): Promise<{
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    accountId: Id<"finance_accounts">;
    parentCategoryId: Id<"finance_categories">;
    childCategoryId: Id<"finance_categories">;
  }> {
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // PR — dedicated budgets: both users need an active budget
    // for the engine filter.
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
    return { ownerId, granteeId, accountId, parentCategoryId, childCategoryId };
  }

  async function grantAccount(
    t: ReturnType<typeof convexTest>,
    args: {
      ownerId: Id<"users">;
      granteeId: Id<"users">;
      accountId: Id<"finance_accounts">;
    },
  ): Promise<void> {
    await t.run(async (ctx) =>
      ctx.db.insert("social_share_grants", {
        ownerId: args.ownerId,
        granterId: args.ownerId,
        granteeId: args.granteeId,
        root: {
          domainId: "finance",
          entityType: "account",
          entityId: args.accountId,
        },
        isActive: true,
        grantedAt: 0,
      }),
    );
  }

  async function grantCategory(
    t: ReturnType<typeof convexTest>,
    args: {
      ownerId: Id<"users">;
      granteeId: Id<"users">;
      categoryId: Id<"finance_categories">;
    },
  ): Promise<void> {
    await t.run(async (ctx) =>
      ctx.db.insert("social_share_grants", {
        ownerId: args.ownerId,
        granterId: args.ownerId,
        granteeId: args.granteeId,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: args.categoryId,
        },
        isActive: true,
        grantedAt: 0,
      }),
    );
  }

  it("dedupes a shared rule reached through 3 different grants (3100, not 9300)", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, accountId, parentCategoryId, childCategoryId } =
      await setupSharedFixture(t);

    // The same rule is reachable through three different grants:
    // 1. account-root grant (lists all owner's rules)
    // 2. category-root grant on the parent category
    // 3. category-root grant on the child category
    // Before the fix the rule appeared in 3 separate snapshots
    // and the per-month planned was summed 3 times.
    await grantAccount(t, { ownerId, granteeId, accountId });
    await grantCategory(t, { ownerId, granteeId, categoryId: parentCategoryId });
    await grantCategory(t, { ownerId, granteeId, categoryId: childCategoryId });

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

    const yearResult = await t
      .withIdentity({ subject: granteeId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "shared",
      });

    for (const m of yearResult.months) {
      const node = yearResult.byMonth[m].byCategoryId[childCategoryId];
      expect(node?.planned).toBe(3100);
    }
  });

  it("parity: getBudgetTreeForYear matches getBudgetTree in shared scope with multi-grant setup", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, accountId, parentCategoryId, childCategoryId } =
      await setupSharedFixture(t);

    await grantAccount(t, { ownerId, granteeId, accountId });
    await grantCategory(t, { ownerId, granteeId, categoryId: parentCategoryId });
    await grantCategory(t, { ownerId, granteeId, categoryId: childCategoryId });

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

    const asGrantee = t.withIdentity({ subject: granteeId });
    const year = 2026;
    const yearResult = await asGrantee.query(
      api.finance.budgetTree.getBudgetTreeForYear,
      { year, scope: "shared" },
    );
    for (const monthKey of yearResult.months) {
      const monthResult = await asGrantee.query(
        api.finance.budgetTree.getBudgetTree,
        { monthKey, scope: "shared" },
      );
      const a = monthResult.byCategoryId[childCategoryId];
      const b = yearResult.byMonth[monthKey].byCategoryId[childCategoryId];
      expect(b?.planned).toBe(a?.planned);
      expect(b?.realized).toBe(a?.realized);
    }
  });

  it("dedupes a shared rule the grantee also reaches via group membership", async () => {
    // The grantee shares a finance_group with the owner. The owner
    // creates a rule scoped to that group. The grantee also has a
    // category-root share grant on the rule's category. Without the
    // dedup, the rule would be in BOTH `data.rules` (via group) AND
    // `sharedRules` (via share), and the planned accumulator would
    // sum it twice.
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId, parentCategoryId, childCategoryId } =
      await setupSharedFixture(t);

    const groupId = await t.run(async (ctx) =>
      ctx.db.insert("finance_groups", {
        ownerId,
        name: "Shared group",
        createdAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_group_members", {
        userId: granteeId,
        groupId,
        role: "member",
        createdAt: 0,
      }),
    );
    await grantCategory(t, { ownerId, granteeId, categoryId: childCategoryId });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        groupId,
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

    const yearResult = await t
      .withIdentity({ subject: granteeId })
      .query(api.finance.budgetTree.getBudgetTreeForYear, {
        year: 2026,
        scope: "shared",
      });

    for (const m of yearResult.months) {
      const node = yearResult.byMonth[m].byCategoryId[childCategoryId];
      expect(node?.planned).toBe(3100);
    }
  });
});
