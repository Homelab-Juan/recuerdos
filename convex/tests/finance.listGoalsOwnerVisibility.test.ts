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

async function insertUser(
  t: ReturnType<typeof convexTest>,
): Promise<Id<"users">> {
  return await t.run(async (ctx) => ctx.db.insert("users", {}));
}

async function insertAccount(
  t: ReturnType<typeof convexTest>,
  args: { userId: Id<"users">; name?: string },
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: args.userId,
      name: args.name ?? "Test",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: { userId: Id<"users">; name?: string },
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: args.name ?? "Cat",
      isDeleted: false,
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
    entityType: "account" | "category" | "store";
    entityId: string;
  },
): Promise<Id<"social_share_grants">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("social_share_grants", {
      ownerId: args.ownerId,
      granterId: args.ownerId,
      granteeId: args.granteeId,
      root: {
        domainId: "finance",
        entityType: args.entityType,
        entityId: args.entityId,
      },
      isActive: true,
      grantedAt: 0,
    }),
  );
}

async function insertTransaction(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
  },
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: args.userId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      dayKey: "2026-06-15",
      occurredAt: 0,
      kind: "expense",
      amount: 10,
      isSplit: false,
      excludeFromBudget: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("listGoals: owner-side visibility + snapshot consumption (PR 7)", () => {
  it("owner sees the grantee's goal on the shared account's category", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Grantee's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: granteesCategoryId,
    });
    const asGrantee = t.withIdentity({ subject: granteeId });
    const { id: goalId } = await asGrantee.mutation(
      api.finance.financeGoals.createGoal,
      {
        name: "Grantee's savings goal",
        pillar: "savings",
        targetAmount: 5000,
        startDayKey: "2026-01-01",
        categoryId: granteesCategoryId,
      },
    );

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(api.finance.financeGoals.listGoals, {
      scope: "all",
    });
    const goalIds = (rows as Array<{ goalId: Id<"finance_goals"> }>).map(
      (r) => r.goalId,
    );
    expect(goalIds).toContain(goalId);
  });

  it("owner does NOT see a grantee's goal for a private-only category", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesPrivateAccountId = await insertAccount(t, {
      userId: granteeId,
      name: "Grantee's private",
    });
    const privateCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Private only",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: granteeId,
      accountId: granteesPrivateAccountId,
      categoryId: privateCategoryId,
    });
    const asGrantee = t.withIdentity({ subject: granteeId });
    const { id: goalId } = await asGrantee.mutation(
      api.finance.financeGoals.createGoal,
      {
        name: "Grantee's private goal",
        pillar: "savings",
        targetAmount: 100,
        startDayKey: "2026-01-01",
        categoryId: privateCategoryId,
      },
    );

    const asOwner = t.withIdentity({ subject: ownerId });
    const rows = await asOwner.query(api.finance.financeGoals.listGoals, {
      scope: "all",
    });
    const goalIds = (rows as Array<{ goalId: Id<"finance_goals"> }>).map(
      (r) => r.goalId,
    );
    expect(goalIds).not.toContain(goalId);
  });

  it("grantee still sees the owner's goal through the shared snapshot", async () => {
    // Regression: the snapshot consumption path must surface
    // goals the owner created and linked to a shared-account
    // category.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const ownersCategoryId = await insertCategory(t, {
      userId: ownerId,
      name: "Owner's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: ownersCategoryId,
    });
    const asOwner = t.withIdentity({ subject: ownerId });
    const { id: goalId } = await asOwner.mutation(
      api.finance.financeGoals.createGoal,
      {
        name: "Owner's savings goal",
        pillar: "savings",
        targetAmount: 2000,
        startDayKey: "2026-01-01",
        categoryId: ownersCategoryId,
      },
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const rows = await asGrantee.query(api.finance.financeGoals.listGoals, {
      scope: "shared",
    });
    const goalIds = (rows as Array<{ goalId: Id<"finance_goals"> }>).map(
      (r) => r.goalId,
    );
    expect(goalIds).toContain(goalId);
  });

  it("dedups when the same goal is reachable through multiple paths", async () => {
    // The owner's own goal on the shared account is reachable
    // through (a) OWNED, (b) visible-category, (c) shared
    // snapshot if the grantee queries. In a single list
    // call only (a) and (b) are the same call path, but the
    // shared snapshot dedup clause could create a duplicate
    // for a goal in a bilateral setup. The test ensures
    // dedup holds: a goal present in both the OWNED filter
    // and the shared snapshot appears exactly once.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const ownersCategoryId = await insertCategory(t, {
      userId: ownerId,
      name: "Owner's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: ownersCategoryId,
    });
    const asOwner = t.withIdentity({ subject: ownerId });
    const { id: goalId } = await asOwner.mutation(
      api.finance.financeGoals.createGoal,
      {
        name: "Owner's savings goal",
        pillar: "savings",
        targetAmount: 2000,
        startDayKey: "2026-01-01",
        categoryId: ownersCategoryId,
      },
    );

    const rows = await asOwner.query(api.finance.financeGoals.listGoals, {
      scope: "all",
    });
    const matches = (rows as Array<{ goalId: Id<"finance_goals"> }>).filter(
      (r) => r.goalId === goalId,
    );
    expect(matches.length).toBe(1);
  });
});
