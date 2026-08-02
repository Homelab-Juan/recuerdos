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

async function seedBothUsers(
  t: ReturnType<typeof convexTest>,
): Promise<{ ownerId: Id<"users">; granteeId: Id<"users"> }> {
  const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  // PR — dedicated budgets: each user needs an active budget.
  await t.run(async (ctx) => {
    const ob = await ctx.db.insert("finance_budgets", {
      userId: ownerId,
      name: "Owner budget",
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(ownerId, { activeBudgetId: ob });
    const gb = await ctx.db.insert("finance_budgets", {
      userId: granteeId,
      name: "Grantee budget",
      createdAt: 0,
      updatedAt: 0,
    });
    await ctx.db.patch(granteeId, { activeBudgetId: gb });
  });
  return { ownerId, granteeId };
}

async function insertBudget(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    budgetId?: Id<"finance_budgets">;
    name?: string;
  },
): Promise<Id<"finance_budgets">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_budgets", {
      userId: args.userId,
      ...(args.budgetId ? { _id: args.budgetId } : {}),
      name: args.name ?? "Shared budget",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertActiveGrant(
  t: ReturnType<typeof convexTest>,
  args: {
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    entityType: "budget" | "account" | "category";
    entityId: string;
  },
): Promise<void> {
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: args.ownerId,
      granteeId: args.granteeId,
      domain: "finance",
      resourceType: args.entityType,
      resourceId: args.entityId,
      createdAt: 0,
    }),
  );
}

describe("finance/budgets share contract", () => {
  it("listBudgets includes the user's own budgets only (no grants)", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId } = await seedBothUsers(t);
    // Insert one extra budget on top of the seed budget.
    await insertBudget(t, { userId: ownerId });

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(api.finance.budgets.listBudgets, {});
    // seedBothUsers gives the owner one budget; the insert adds
    // another. Both are own, none are shared.
    expect(rows).toHaveLength(2);
    expect(rows.every((r: any) => !r.isShared)).toBe(true);
  });

  it("listBudgets surfaces a budget shared with the user via a budget-root grant", async () => {
    const t = convexTest({ schema, modules });
    const { ownerId, granteeId } = await seedBothUsers(t);
    const budgetId = await insertBudget(t, { userId: ownerId });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "budget",
      entityId: budgetId,
    });

    const asGrantee = t.withIdentity({ subject: granteeId });
    const rows = await asGrantee.query(api.finance.budgets.listBudgets, {});
    expect(rows).toHaveLength(2); // 1 own + 1 shared
    const shared = rows.find((r: any) => r._id === budgetId);
    expect(shared).toBeTruthy();
    expect(shared!.isShared).toBe(true);
    expect(shared!.sharedFrom).toBe(ownerId);
  });
});
