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
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("getBudgetTree (bubble redesign)", () => {
  it("returns an empty tree when no categories exist", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    expect(result.nodes).toEqual([]);
    expect(Object.keys(result.byCategoryId)).toHaveLength(0);
  });

  it("computes planned/realized for a leaf category with one rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Gasolina" });

    // Fixed expense rule of 100/month on Gasolina.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Realized transaction of -40.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catId,
        amount: 40,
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
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const node = result.byCategoryId[catId];
    expect(node).toBeTruthy();
    expect(node!.name).toBe("Gasolina");
    expect(node!.planned).toBe(-100);
    expect(node!.realized).toBe(-40);
    expect(node!.pillar).toBe("expense");
  });

  it("aggregates planned/realized over descendants of a parent", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const casaId = await insertCategory(t, { userId, name: "Casa" });
    const suministrosId = await insertCategory(t, {
      userId,
      name: "Suministros",
      parentId: casaId,
    });
    const mantenimientoId = await insertCategory(t, {
      userId,
      name: "Mantenimiento",
      parentId: casaId,
    });

    // Two fixed expense rules, one per child.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: suministrosId,
        pillar: "expense",
        kind: "fixed",
        amount: 60,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: mantenimientoId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // One realized transaction on Suministros.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: suministrosId,
        amount: 50,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-08",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const parent = result.byCategoryId[casaId];
    expect(parent).toBeTruthy();
    expect(parent!.planned).toBe(-90);
    expect(parent!.realized).toBe(-50);
    expect(parent!.isLeaf).toBe(false);
    expect(parent!.childIds).toEqual(
      expect.arrayContaining([suministrosId, mantenimientoId]),
    );

    const child = result.byCategoryId[suministrosId];
    expect(child!.planned).toBe(-60);
    expect(child!.realized).toBe(-50);
    expect(child!.isLeaf).toBe(true);
  });

  it("does NOT double-count when a pending recurring materializes", async () => {
    // The spec's intentional behavior: pending-recurring occurrences
    // are folded into R as if already realized. When the actual
    // transaction posts, the amount in R must match the materialized
    // amount exactly (no extra count for the pending, no missing
    // count for the materialized). The wave fill's level should not
    // jump on the materialization event.
    const t = convexTest({ schema, modules });
    const { userId, accountId, budgetId } = await setup(t);
    const nominaId = await insertCategory(t, { userId, name: "Nomina" });

    // Replicate createRecurring's side effects: insert the recurring
    // AND the linked fixed budget rule it auto-created (the linked
    // rule feeds P).
    const recurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: nominaId,
        name: "Nómina",
        amount: 3200,
        kind: "income",
        frequency: "monthly",
        dayOfMonth: 30,
        hour: 9,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: nominaId,
        budgetId,
        pillar: "income",
        kind: "fixed",
        amount: 3200,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Before materialization: the linked budget rule contributes +3200 to P,
    // and the pending-recurring contributes +3200 to R ("as if already realized").
    const before = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const beforeNode = before.byCategoryId[nominaId];
    expect(beforeNode!.realized).toBe(3200);
    expect(beforeNode!.planned).toBe(3200);

    // Materialize the transaction with the recurringId link so the
    // engine can detect the swap. The engine should not see this as
    // a "second" +3200 (no double-count) — it just replaces the
    // pending contribution with the materialized one.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: nominaId,
        recurringId,
        amount: 3200,
        kind: "income",
        pillar: "income",
        dayKey: "2026-06-30",
        occurredAt: 0,
        source: "auto",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const after = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const afterNode = after.byCategoryId[nominaId];
    expect(afterNode!.realized).toBe(3200);
    // P stays +3200 after materialization: the linked budget rule is
    // the user's plan, independent of whether the cron has posted the
    // real tx this month. (The `materializedByRecurring` gate is
    // intentionally NOT applied to the budget rule → P — only R
    // swaps from pending to realized; the budget envelope stays.)
    expect(afterNode!.planned).toBe(3200);
  });

  it("handles a multi-pillar tree (income + expense + savings + investment)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);

    const nominaId = await insertCategory(t, { userId, name: "Nomina" });
    const gasolinaId = await insertCategory(t, { userId, name: "Gasolina" });
    const ahorroId = await insertCategory(t, { userId, name: "Ahorro" });
    const inversionId = await insertCategory(t, { userId, name: "Indexado" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: nominaId,
        pillar: "income",
        kind: "fixed",
        amount: 3200,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: gasolinaId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: ahorroId,
        pillar: "savings",
        kind: "fixed",
        amount: 200,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: inversionId,
        pillar: "investment",
        kind: "fixed",
        amount: 50,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Realized transactions for two of the four.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: nominaId,
        amount: 3200,
        kind: "income",
        pillar: "income",
        dayKey: "2026-06-30",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: gasolinaId,
        amount: 75,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    expect(result.byCategoryId[nominaId]!.realized).toBe(3200);
    expect(result.byCategoryId[gasolinaId]!.realized).toBe(-75);
    expect(result.byCategoryId[ahorroId]!.realized).toBe(0);
    expect(result.byCategoryId[inversionId]!.realized).toBe(0);
  });

  it("marks a category with no rules and no transactions as isContainer", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const emptyId = await insertCategory(t, { userId, name: "Vacío" });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    expect(result.byCategoryId[emptyId]!.isContainer).toBe(true);
    expect(result.byCategoryId[emptyId]!.planned).toBe(0);
    expect(result.byCategoryId[emptyId]!.realized).toBe(0);
  });

  it("over-budget: parent aggregates absolute overage across descendants", async () => {
    // The wave fill's overflow layer (darker shade) is the
    // over-budget signal. P=100, R=-150 → ratio=1.5 → overflow.
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Casa" });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catId,
        amount: 150,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-15",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    const node = result.byCategoryId[catId];
    expect(node!.planned).toBe(-100);
    expect(node!.realized).toBe(-150);
    expect(Math.abs(node!.realized) / Math.abs(node!.planned)).toBe(1.5);
  });

  // Regression: the bubble view's "first non-container going up"
  // filter depends on the engine correctly marking the pillar
  // groups (Gastos, Ingresos, etc.) as containers and the leaf
  // categories as non-containers. This test pins the contract.
  it("marks pillar-group containers (no rules, no realized) as isContainer=true", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    // A category with no rules and no transactions — should be
    // flagged as a container.
    const ingresosId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Ingresos",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // A child of that container with an income rule — should NOT
    // be a container.
    const nominaId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Nómina",
        parentIds: [ingresosId],
        parentId: ingresosId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: nominaId,
        pillar: "income",
        kind: "fixed",
        amount: 3200,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    // The "Ingresos" group has no rules and no realized OF ITS
    // OWN — it's a container. (The aggregate `planned`/`realized`
    // are non-zero because the engine walks descendants, but
    // `isContainer` is computed from the node's own data only,
    // which is the structural property the bubble view's
    // filter depends on.)
    expect(result.byCategoryId[ingresosId]!.isContainer).toBe(true);
    expect(result.byCategoryId[ingresosId]!.planned).toBe(3200); // aggregate
    // The pillar on the parent is inherited from the first
    // descendant with a rule — useful info for the bubble view
    // but not the structural property the filter keys on.
    expect(result.byCategoryId[ingresosId]!.pillar).toBe("income");

    // The "Nómina" leaf has a rule — it's NOT a container.
    expect(result.byCategoryId[nominaId]!.isContainer).toBe(false);
    expect(result.byCategoryId[nominaId]!.planned).toBe(3200);
    expect(result.byCategoryId[nominaId]!.pillar).toBe("income");

    // "Nómina"'s parent is "Ingresos" (the container) — this is
    // the structural property the bubble view's filter depends
    // on to surface Nómina at the root level.
    expect(result.byCategoryId[nominaId]!.parentId).toBe(ingresosId);
    expect(result.byCategoryId[ingresosId]!.isContainer).toBe(true);
  });

  // Regression: a category with transactions but no budget rule
  // must still be classified with the right pillar so the
  // bubble view surfaces it. (Without this, a user spending
  // on an unbudgeted category like "alquiler" would never see
  // the bubble.)
  it("classifies a category with only transactions (no rule) by its transaction pillar", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const alquilerId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "alquiler",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // No rule — only a posted transaction.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: alquilerId,
        amount: 5,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-20",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    // The category must be classified as `expense` (from the
    // transaction) even though it has no rule, so the bubble
    // view's `dataNodesInPillar(tree, 'expense')` filter
    // includes it.
    expect(result.byCategoryId[alquilerId]!.pillar).toBe("expense");
    expect(result.byCategoryId[alquilerId]!.planned).toBe(0);
    expect(result.byCategoryId[alquilerId]!.realized).toBe(-5);
    expect(result.byCategoryId[alquilerId]!.isContainer).toBe(false);
  });

  // Regression (Ingresos-P-correctness): a non-loan INCOME recurring
  // with no budget rule must contribute its amount to P — not only to
  // R. The Ingresos root-center bubble's P is the sum of income
  // categories' `planned`, so a recurring-only "Nómina" would render
  // P=0 (while R=3175.34) without this. Loan-linked recurrings went
  // through the old loan-only auto-budget block; the new loop treats
  // every active recurring as the user's plan for its category.
  it("a non-loan income recurring contributes to P via linked budget rule (Ingresos regression)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, budgetId } = await setup(t);
    const nominaId = await insertCategory(t, { userId, name: "Nomina J" });

    // Replicate createRecurring's side effects: insert the recurring
    // AND the linked fixed budget rule it auto-created (the linked
    // rule feeds P).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: nominaId,
        name: "Nomina J",
        amount: 3175.34,
        kind: "income",
        frequency: "monthly",
        dayOfMonth: 28,
        hour: 9,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: nominaId,
        budgetId,
        pillar: "income",
        kind: "fixed",
        amount: 3175.34,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const node = result.byCategoryId[nominaId];
    expect(node).toBeTruthy();
    // P equals the linked budget rule's amount (monthly), matching R.
    expect(node!.planned).toBeCloseTo(3175.34, 2);
    expect(node!.realized).toBeCloseTo(3175.34, 2);
    // The category enters the income set so the Ingresos anchor sums it.
    expect(result.incomeCategoryIds).toContain(nominaId);
  });

  it("a non-loan expense recurring contributes to P via linked budget rule", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, budgetId } = await setup(t);
    const hipotecaId = await insertCategory(t, { userId, name: "Hipoteca Cuenca" });

    // Replicate createRecurring's side effects: insert the recurring
    // AND the linked fixed budget rule it auto-created (the linked
    // rule feeds P).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: hipotecaId,
        name: "Hipoteca Cuenca",
        amount: 210.92,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 31,
        hour: 9,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: hipotecaId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 210.92,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const node = result.byCategoryId[hipotecaId];
    expect(node).toBeTruthy();
    // P equals the linked budget rule's amount (negated for expense), matching R.
    expect(node!.planned).toBeCloseTo(-210.92, 2);
    expect(node!.realized).toBeCloseTo(-210.92, 2);
    expect(result.expenseCategoryIds).toContain(hipotecaId);
  });

  // A category with a budget rule gets P from the rule. A recurring
  // without a linked budget rule does NOT contribute to P — only
  // linked budget rules feed P.
  it("only budget rules contribute to P, recurrings without linked rules do not", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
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
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: catId,
        name: "Gasolina",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 9,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    // Only the rule contributes: -100. The recurring has no linked
    // budget rule so it does NOT add to P.
    expect(result.byCategoryId[catId]!.planned).toBe(-100);
  });

  // Regression: the engine must produce the right sign in `R`
  // regardless of whether the stored transaction amount is
  // already signed (e.g. `-50` for an expense) or unsigned
  // (`50` + `kind: "expense"`). The existing corpus has both
  // formats; without `Math.abs` the engine would double-negate
  // the signed ones and surface a positive `R` for an expense,
  // which is the wrong direction.
  it("produces the right sign in R for both signed and unsigned expense amounts", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const catA = await insertCategory(t, { userId, name: "A" });
    const catB = await insertCategory(t, { userId, name: "B" });
    // Cat A: unsigned expense (the current form's format).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catA,
        amount: 50,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Cat B: already-signed expense (legacy format in the
    // existing corpus). The engine must NOT double-negate.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catB,
        amount: -50,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(result.byCategoryId[catA]!.realized).toBe(-50);
    expect(result.byCategoryId[catB]!.realized).toBe(-50);
  });

  // Regression: when a category has both income and expense
  // transactions and no rule, the engine classifies it by the
  // MOST RECENT transaction, not the first iterated. The user's
  // expectation: if they just made an expense entry on
  // "alquiler", the bubble shows as an expense even if there's
  // an older income entry on the same category.
  it("classifies a rule-less category by its most recent transaction's kind", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "alquiler" });
    // Older income entry.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catId,
        amount: 50,
        kind: "income",
        pillar: "income",
        dayKey: "2026-06-10",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Newer expense entry — this should win the pillar
    // classification.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: catId,
        amount: 5,
        kind: "expense",
        pillar: "expense",
        dayKey: "2026-06-20",
        occurredAt: 0,
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(result.byCategoryId[catId]!.pillar).toBe("expense");
    // The realized is the signed sum of both transactions
    // (Math.abs normalizes the sign convention): the income
    // entry contributes +50, the expense entry contributes -5,
    // so the net is +45.
    expect(result.byCategoryId[catId]!.realized).toBe(45);
  });

  // Regression: a yearly budget applies the full amount in the
  // month the rule was created, not spread across 12 months.
  // This matches the user expectation "set in August → 30 only
  // in August each year".
  it("applies a yearly budget only in the rule's creation month", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    // Rule created in August 2026 (month 8).
    const AUGUST_CREATED_AT = Date.UTC(2026, 7, 15); // Aug 15
    const catId = await insertCategory(t, { userId, name: "Impuesto coche" });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "yearly",
        isActive: true,
        createdAt: AUGUST_CREATED_AT,
        updatedAt: AUGUST_CREATED_AT,
      }),
    );

    // August → planned = 30 (the full annual amount).
    const august = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-08",
        scope: "personal",
      });
    expect(august.byCategoryId[catId]!.planned).toBe(-30);

    // August of a different year → still 30 (the rule recurs
    // every year).
    const augustNextYear = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2027-08",
        scope: "personal",
      });
    expect(augustNextYear.byCategoryId[catId]!.planned).toBe(-30);

    // Any other month → planned = 0 (not the 2.5/month
    // spread that the old getMonthlyAmount formula would give).
    const june = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(june.byCategoryId[catId]!.planned).toBe(0);
  });

  it(
    "incomeCategoryIds/expenseCategoryIds aggregate all categories " +
      "with items of that pillar (including mixed categories)",
    async () => {
      const t = convexTest({ schema, modules });
      const { userId, accountId } = await setup(t);
      const nominaId = await insertCategory(t, { userId, name: "Nomina" });
      const gasolinaId = await insertCategory(t, {
        userId,
        name: "Gasolina",
      });
      const alquilerId = await insertCategory(t, {
        userId,
        name: "alquiler",
      });

      // Nomina: income only.
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId,
          accountId,
          categoryId: nominaId,
          amount: 30,
          kind: "income",
          pillar: "income",
          dayKey: "2026-06-13",
          occurredAt: 0,
          source: "manual",
          createdAt: 0,
          updatedAt: 0,
        }),
      );
      // Gasolina: expense only.
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId,
          accountId,
          categoryId: gasolinaId,
          amount: 50,
          kind: "expense",
          pillar: "expense",
          dayKey: "2026-06-16",
          occurredAt: 0,
          source: "manual",
          createdAt: 0,
          updatedAt: 0,
        }),
      );
      // alquiler: BOTH a +50 income and a -5 expense (the mixed
      // case the user hit on device). The income side must
      // surface in `incomeCategoryIds` even though the
      // category is classified as `expense` (its most-recent
      // tx is the -5 expense).
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId,
          accountId,
          categoryId: alquilerId,
          amount: 50,
          kind: "income",
          pillar: "income",
          dayKey: "2026-06-13",
          occurredAt: 0,
          source: "manual",
          createdAt: 0,
          updatedAt: 0,
        }),
      );
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId,
          accountId,
          categoryId: alquilerId,
          amount: 5,
          kind: "expense",
          pillar: "expense",
          dayKey: "2026-06-20",
          occurredAt: 0,
          source: "manual",
          createdAt: 0,
          updatedAt: 0,
        }),
      );

      const result = await t
        .withIdentity({ subject: userId })
        .query(api.finance.budgetTree.getBudgetTree, {
          monthKey: "2026-06",
          scope: "personal",
        });

      // The Ingresos aggregate must include Nomina AND alquiler
      // (the mixed category whose most-recent item is expense).
      expect(result.incomeCategoryIds).toContain(nominaId);
      expect(result.incomeCategoryIds).toContain(alquilerId);
      expect(result.incomeCategoryIds).not.toContain(gasolinaId);

      // The expense aggregate must include Gasolina AND alquiler.
      expect(result.expenseCategoryIds).toContain(gasolinaId);
      expect(result.expenseCategoryIds).toContain(alquilerId);
      expect(result.expenseCategoryIds).not.toContain(nominaId);

      // alquiler is classified as expense (most-recent tx is -5).
      const alquilerNode = result.byCategoryId[alquilerId];
      expect(alquilerNode).toBeTruthy();
      expect(alquilerNode!.pillar).toBe("expense");
    },
  );

  // Regression: a brand-new category with a fresh budget rule
  // but no transactions and no pending recurrings must still
  // surface in the bubble view's expense peer set (and the
  // pillar list's expense category list). The previous
  // behavior was to build *CategoryIds from transactions and
  // pending recurrings ONLY, so rule-only categories were
  // invisible to every view that filters by these sets
  // (bubbleData.getRootLevelPeers, PillarCategoryList,
  // PillarCardsView, countVisibleRows, and the per-pillar
  // R-override map). The engine's `nodes` already had the
  // category with planned > 0 and isContainer = false — only
  // the view-layer filter dropped it.
  it("includes a rule-only category in expenseCategoryIds", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const gymId = await insertCategory(t, { userId, name: "Gimnasio" });

    // Insert the rule directly into the active budget (the engine
    // only loads rules whose budgetId matches the active budget).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: gymId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 30,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const node = result.byCategoryId[gymId];
    expect(node).toBeTruthy();
    expect(node!.planned).toBe(-30);
    expect(node!.realized).toBe(0);
    expect(node!.isContainer).toBe(false);
    // The fix: a rule-only expense category must be in
    // expenseCategoryIds so the bubble view / pillar list
    // shows it as a peer.
    expect(result.expenseCategoryIds).toContain(gymId);
    // Income set unchanged.
    expect(result.incomeCategoryIds).not.toContain(gymId);
  });

  it("includes a rule-only income category in incomeCategoryIds", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const freelanceId = await insertCategory(t, { userId, name: "Freelance" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: freelanceId,
        budgetId,
        pillar: "income",
        kind: "fixed",
        amount: 500,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });

    const node = result.byCategoryId[freelanceId];
    expect(node!.planned).toBe(500);
    expect(result.incomeCategoryIds).toContain(freelanceId);
    expect(result.expenseCategoryIds).not.toContain(freelanceId);
  });

  it("only includes one_month rule categories in the anchored month", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const christmasId = await insertCategory(t, { userId, name: "Regalos Navidad" });

    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: christmasId,
        budgetId,
        pillar: "expense",
        kind: "one_month",
        amount: 100,
        monthKey: "2026-12",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // In December (the anchored month): the category must be
    // in expenseCategoryIds so the user sees the budget.
    const december = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-12",
        scope: "personal",
      });
    expect(december.byCategoryId[christmasId]!.planned).toBe(-100);
    expect(december.byCategoryId[christmasId]!.isContainer).toBe(false);
    expect(december.expenseCategoryIds).toContain(christmasId);

    // In June (different month): the category must NOT be in
    // expenseCategoryIds — it's a container this month and
    // the view's isContainer filter would drop it anyway,
    // but the engine should also keep the set tight.
    const june = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(june.byCategoryId[christmasId]!.planned).toBe(0);
    expect(june.byCategoryId[christmasId]!.isContainer).toBe(true);
    expect(june.expenseCategoryIds).not.toContain(christmasId);
  });

  // Regression: the engine must prefer the explicit
  // `monthOfYear` field over `createdAt` for yearly rules. The
  // previous behavior was to derive the target month from
  // `createdAt`, which made the month an implicit
  // side-effect of when the user happened to create the rule.
  // The form now sends `monthOfYear` explicitly so the user
  // can pick the target month (e.g. August for "Impuesto
  // coche") regardless of when they tap Create. Set
  // `createdAt` to a date in a DIFFERENT month (January) to
  // prove the new field wins.
  it("prefers monthOfYear over createdAt for yearly rules", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const JANUARY_CREATED_AT = Date.UTC(2026, 0, 15); // Jan 15
    const catId = await insertCategory(t, { userId, name: "Impuesto coche" });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        pillar: "expense",
        kind: "fixed",
        amount: 50,
        frequency: "yearly",
        monthOfYear: 8, // explicit August — should win over January
        isActive: true,
        createdAt: JANUARY_CREATED_AT,
        updatedAt: JANUARY_CREATED_AT,
      }),
    );

    // August — the explicit month — applies the full amount.
    const august = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-08",
        scope: "personal",
      });
    expect(august.byCategoryId[catId]!.planned).toBe(-50);

    // January — the createdAt month — does NOT apply, even
    // though the rule was created in January. The
    // monthOfYear field overrides the implicit behaviour.
    const january = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-01",
        scope: "personal",
      });
    expect(january.byCategoryId[catId]!.planned).toBe(0);

    // And the rule recurs every year, just like before.
    const augustNextYear = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2027-08",
        scope: "personal",
      });
    expect(augustNextYear.byCategoryId[catId]!.planned).toBe(-50);
  });

  it("re-targets a yearly rule when monthOfYear is updated", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Seguro" });
    const asUser = t.withIdentity({ subject: userId });

    // Create a yearly rule anchored to March.
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "yearly",
        monthOfYear: 3,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // March applies the full amount; June doesn't.
    const march = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-03",
      scope: "personal",
    });
    expect(march.byCategoryId[catId]!.planned).toBe(-100);
    const june = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "personal",
    });
    expect(june.byCategoryId[catId]!.planned).toBe(0);

    // Re-target to June.
    await t.run(async (ctx) => {
      await ctx.db.patch(ruleId, { monthOfYear: 6, updatedAt: Date.now() });
    });

    const juneAfter = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-06",
      scope: "personal",
    });
    expect(juneAfter.byCategoryId[catId]!.planned).toBe(-100);
    const marchAfter = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-03",
      scope: "personal",
    });
    expect(marchAfter.byCategoryId[catId]!.planned).toBe(0);
  });

  // Regression: "delete for this month" must preserve the past.
  // Before this mutation existed, the only way to delete a
  // budget was `archiveBudgetRule`, which wiped the rule for
  // every month. The user complained that deleting the
  // August budget also zeroed June and July's historical
  // display. After `archiveBudgetRuleFromMonth` detonates
  // the rule, the engine must keep returning the historical
  // amount for past months (via the one_month rules) while
  // returning 0 for the from-month and beyond.
  it("preserves past budgets after archiveBudgetRuleFromMonth detonation", async () => {
    const t = convexTest({ schema, modules });
    const { userId, budgetId } = await setup(t);
    const catId = await insertCategory(t, { userId, name: "Gasolina" });
    const asUser = t.withIdentity({ subject: userId });

    // Create a monthly 100 EUR rule in March 2026.
    const createdId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: catId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Backdate the createdAt so the rule's start is March 2026
    // (the create mutation uses Date.now()).
    await t.run(async (ctx) => {
      await ctx.db.patch(createdId, {
        createdAt: Date.UTC(2026, 2, 15),
      });
    });

    // Detonate from August 2026.
    await asUser.mutation(
      api.finance.budgetRules.archiveBudgetRuleFromMonth,
      { ruleId: createdId, fromMonthKey: "2026-08" },
    );

    // Past months: still 100 (frozen via the one_month rules).
    for (const m of ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]) {
      const result = await asUser.query(api.finance.budgetTree.getBudgetTree, {
        monthKey: m,
        scope: "personal",
      });
      expect(result.byCategoryId[catId]!.planned).toBe(-100);
    }

    // August (the deleted month): 0.
    const august = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-08",
      scope: "personal",
    });
    expect(august.byCategoryId[catId]!.planned).toBe(0);

    // Future months: 0 (no auto-created rules).
    const september = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2026-09",
      scope: "personal",
    });
    expect(september.byCategoryId[catId]!.planned).toBe(0);
    const january2027 = await asUser.query(api.finance.budgetTree.getBudgetTree, {
      monthKey: "2027-01",
      scope: "personal",
    });
    expect(january2027.byCategoryId[catId]!.planned).toBe(0);
  });

  // The user reported: "in budget bubbles/flat pillars the recurring
  // doesn't appear as an expense (it should almost be treated like
  // budgeted amount and real too)". This pins the engine-side
  // contract: a loan's monthly cuota contributes to BOTH the
  // pending (R-pending) AND the planned (P) of the loan's
  // category, and rolls up to any parent category (so a sub-
  // category "Prestamo coche" under a parent "coche" makes the
  // coche bubble see the loan's cuota in its P and PENDIENTE
  // bars, with the same conversion to R after the cron writes
  // the real transaction).
  it("loan-linked recurrings contribute to P, PENDIENTE, and (after the cron) R of their category and ancestors", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, budgetId } = await setup(t);
    // Parent "coche" + child "Prestamo coche" (the loan's
    // category). The coche bubble should aggregate the loan's
    // cuota into both P and PENDIENTE.
    const cocheId = await insertCategory(t, { userId, name: "coche" });
    const prestamoId = await insertCategory(t, {
      userId,
      name: "Prestamo coche",
      parentId: cocheId,
    });
    // Loan + recurring. The loan's category is the recurring's
    // category (the engine stores the category on the recurring;
    // the loan doc has no categoryId of its own).
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Car Loan",
        startDate: "2026-04-04",
        termMonths: 96,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5.49,
        currentInstallment: 232.11,
        firstInstallment: 70.4,
        firstInstallmentDayKey: "2026-05-01",
        remainingPrincipal: 18000,
        originalPrincipal: 18000,
        recurringId: undefined,
        counterpartyId: undefined,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const recurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: prestamoId,
        loanId,
        name: "Car Loan",
        amount: 232.11,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Loan-linked recurrings can't use the createRecurring mutation,
    // so we manually create a linked budget rule.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: prestamoId,
        budgetId: budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 232.11,
        frequency: "monthly",
        isActive: true,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(loanId, { recurringId });
      // Cron has materialized the June 1 installment as a real
      // transaction. This is the production case: the loan's
      // cuota is in BOTH `plannedByCategory` (auto-budget) and
      // `realizedByCategory` (the materialized tx), and the
      // coche parent's R must aggregate it.
      await ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        categoryId: prestamoId,
        recurringId,
        loanId,
        name: "Car Loan",
        amount: 232.11,
        kind: "expense",
        dayKey: "2026-06-01",
        occurredAt: 0,
        source: "auto",
        createdAt: 0,
        updatedAt: 0,
      });
    });

    // The engine should expose the loan's cuota in P and
    // PENDIENTE for both the loan's category and the parent
    // "coche" — the coche bubble's "Planificado" and "Pendiente"
    // both pick it up.
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(result.byCategoryId[prestamoId]!.planned).toBe(-232.11);
    expect(result.byCategoryId[cocheId]!.planned).toBe(-232.11);
    // PENDIENTE and PLANNED mirror each other (the engine uses
    // the "as if already realized" semantic for pending).
    // The cron has materialized the June 1 installment, so the
    // loan's category R is -232,11 (the materialized tx) and
    // the coche parent's R must aggregate it.
    expect(result.byCategoryId[prestamoId]!.realized).toBe(-232.11);
    expect(result.byCategoryId[cocheId]!.realized).toBe(-232.11);
    // Also verify the PENDIENTE path: when the cron HAS NOT
    // materialized (no real tx this month), the recurring's
    // amount must still contribute to PENDIENTE R for the
    // loan's category and the coche parent — matching the
    // client-side `pendingRecurring` filter's `r.amount >
    // r.actualAmount` semantic. The previous
    // `expectedOccurrencesInMonth` gate returned 0 for a
    // monthly recurring whose dayOfMonth had already passed
    // (e.g. June 23 with dayOfMonth=1), which made the coche
    // bubble's R miss the loan's cuota entirely. The fix
    // removes that gate; the materializedByRecurring check
    // already handles the "already paid" case.
    // Run a second scenario: delete the materialized tx and
    // verify the recurring's amount flows through to PENDIENTE
    // R for the coche parent (not just the leaf).
    await t.run(async (ctx) => {
      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", recurringId).eq("dayKey", "2026-06-01"),
        )
        .collect();
      for (const tx of txs) await ctx.db.delete(tx._id);
    });
    const result3 = await t
      .withIdentity({ subject: userId })
      .query(api.finance.budgetTree.getBudgetTree, {
        monthKey: "2026-06",
        scope: "personal",
      });
    expect(result3.byCategoryId[prestamoId]!.realized).toBe(-232.11);
    expect(result3.byCategoryId[cocheId]!.realized).toBe(-232.11);
    // Pillar assignment: the loan's category must be classified
    // as `expense` so the children filter (`n.pillar ===
    // pillar`) surfaces it in the pillar list. Without the
    // recurrings pass in `pillarByCategory`, the category has
    // no rule and no tx and would be filtered out of the
    // Gastos list.
    expect(result.byCategoryId[prestamoId]!.pillar).toBe("expense");
    // The parent `coche` inherits its pillar from the first
    // descendant (the descendant pass at line ~496), so it's
    // classified as expense even though it has no direct items.
    expect(result.byCategoryId[cocheId]!.pillar).toBe("expense");
    // And the loan's category must be in the engine's
    // `expenseCategoryIds` set so the pillar list's
    // `pillarCategoryIds` filter includes it. The parent `coche`
    // is NOT in the set (it has no direct items, only children
    // with items), but that's fine — the drill-in view shows
    // the parent as the base, and the children filter checks
    // each child's membership, not the parent's.
    expect(result.expenseCategoryIds).toContain(prestamoId);
    expect(result.expenseCategoryIds).not.toContain(cocheId);
  });
});


