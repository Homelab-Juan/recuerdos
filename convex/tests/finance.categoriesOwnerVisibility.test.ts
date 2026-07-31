/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { getFinanceCategories } from "../finance/categories";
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
  args: {
    userId: Id<"users">;
    name?: string;
  },
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: args.userId,
      name: args.name ?? "Test account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    name?: string;
    isSystem?: boolean;
    parentIds?: Id<"finance_categories">[];
  },
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      name: args.name ?? "Test category",
      ...(args.isSystem !== undefined ? { isSystem: args.isSystem } : {}),
      ...(args.parentIds !== undefined ? { parentIds: args.parentIds } : {}),
      createdAt: 0,
      updatedAt: 0,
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
      dayKey: "2026-01-15",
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

async function insertActiveGrant(
  t: ReturnType<typeof convexTest>,
  args: {
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    entityType: "account" | "category" | "store";
    entityId: string;
  },
): Promise<Id<"share_grants">> {
  return await t.run(async (ctx) =>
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

describe("getFinanceCategories: owner-side visibility (PR 2)", () => {
  it("owner sees the grantee's category when the grantee used it on the shared account", async () => {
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
    // B creates a transaction on A's shared account using B's
    // category. createTransaction reattributes the transaction to
    // A's userId, but the category stays attributed to B. The
    // owner should still see the category in their list.
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: granteesCategoryId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "all" }),
    );

    expect(result.map((c) => c._id)).toContain(granteesCategoryId);
  });

  it("owner does NOT see the grantee's category when used only on a private account", async () => {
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
    const privateOnlyCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Used on private only",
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
      categoryId: privateOnlyCategoryId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "all" }),
    );

    expect(result.map((c) => c._id)).not.toContain(privateOnlyCategoryId);
  });

  it("owner sees the grantee's category in all scopes (including the default 'personal' scope)", async () => {
    // Regression test for the scope-gating bug: the default UI
    // scope is "personal", and a category a grantee created and
    // used on the owner's own shared account must surface in the
    // owner's "personal" category list. Otherwise the category
    // picker on a transaction the owner is looking at has no
    // entry for the grantee's category, and the row renders with
    // empty cells.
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

    const personalResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "personal" }),
    );
    expect(personalResult.map((c) => c._id)).toContain(granteesCategoryId);

    const allResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "all" }),
    );
    expect(allResult.map((c) => c._id)).toContain(granteesCategoryId);
  });

  it("grantee still sees the owner's category (snapshot path is unchanged)", async () => {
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
    // A creates a transaction on the shared account using A's
    // category. The grantee should see the category via the
    // share-snapshot path.
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: ownersCategoryId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, granteeId, { scope: "all" }),
    );

    expect(result.map((c) => c._id)).toContain(ownersCategoryId);
  });

  it("still filters out system categories (isSystem=true)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const systemCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "System",
      isSystem: true,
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
      categoryId: systemCategoryId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "all" }),
    );

    expect(result.map((c) => c._id)).not.toContain(systemCategoryId);
  });

  it("dedups when the same category is reachable through multiple paths", async () => {
    // The owner's own category is also used on the shared account
    // (a transaction the owner created). The owner should see it
    // exactly once.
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

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerId, { scope: "all" }),
    );

    const matches = result.filter((c) => c._id === ownersCategoryId);
    expect(matches.length).toBe(1);
  });

  it("grantee sees the owner's parent category when only a child is used on the shared account", async () => {
    // Regression for the missing-container-parent bug: A shares an
    // account with B; only "Comunidad" (a child of the pure-container
    // "Calderon") is referenced by activity on the account. The
    // account snapshot must include Calderon (via the ancestor
    // closure) so the grantee's local tree can surface the parent.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const calderonId = await insertCategory(t, {
      userId: ownerId,
      name: "Calderon",
    });
    const comunidadId = await insertCategory(t, {
      userId: ownerId,
      name: "Comunidad",
      parentIds: [calderonId],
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
      categoryId: comunidadId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, granteeId, { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).toContain(comunidadId);
    expect(ids).toContain(calderonId);
  });

  it("category-root grant on a child exposes the parent chain", async () => {
    // Sharing a child category must also share its parents (the
    // path up to the root), mirroring the "share the whole tree"
    // rule for category grants.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const calderonId = await insertCategory(t, {
      userId: ownerId,
      name: "Calderon",
    });
    const comunidadId = await insertCategory(t, {
      userId: ownerId,
      name: "Comunidad",
      parentIds: [calderonId],
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "category",
      entityId: comunidadId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, granteeId, { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).toContain(comunidadId);
    expect(ids).toContain(calderonId);
  });
});
