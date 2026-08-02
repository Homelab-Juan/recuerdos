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
  it("returns the user's own budgets, sorted by createdAt", async () => {
    const t = convexTest({ schema, modules });
    const userId = await seedUser(t);

    const second = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Vacaciones",
        createdAt: 200,
        updatedAt: 200,
      }),
    );
    const first = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Mi presupuesto",
        createdAt: 100,
        updatedAt: 100,
      }),
    );
    void second;
    void first;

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
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: bob,
        name: "Bob's",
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
