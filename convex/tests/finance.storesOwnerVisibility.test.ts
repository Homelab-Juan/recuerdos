/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { getFinanceStores } from "../finance/stores";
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
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertStore(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    name?: string;
  },
): Promise<Id<"finance_stores">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_stores", {
      userId: args.userId,
      name: args.name ?? "Test store",
      isDeleted: false,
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
    storeId: Id<"finance_stores">;
  },
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: args.userId,
      accountId: args.accountId,
      storeId: args.storeId,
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

describe("getFinanceStores: owner-side visibility (PR 3)", () => {
  it("owner sees the grantee's store when the grantee used it on the shared account", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesStoreId = await insertStore(t, {
      userId: granteeId,
      name: "Grantee's store",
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
      storeId: granteesStoreId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceStores(ctx, ownerId, [], { scope: "all" }),
    );

    expect(result.map((s) => s._id)).toContain(granteesStoreId);
  });

  it("owner does NOT see the grantee's store when used only on a private account", async () => {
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
    const privateOnlyStoreId = await insertStore(t, {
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
      storeId: privateOnlyStoreId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceStores(ctx, ownerId, [], { scope: "all" }),
    );

    expect(result.map((s) => s._id)).not.toContain(privateOnlyStoreId);
  });

  it("owner sees the grantee's store in all scopes (including the default 'personal' scope)", async () => {
    // Regression test for the scope-gating bug: a store a
    // grantee created and used on the owner's own shared account
    // must surface in the owner's "personal" store list.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesStoreId = await insertStore(t, {
      userId: granteeId,
      name: "Grantee's store",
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
      storeId: granteesStoreId,
    });

    const personalResult = await t.run(async (ctx) =>
      getFinanceStores(ctx, ownerId, [], { scope: "personal" }),
    );
    expect(personalResult.map((s) => s._id)).toContain(granteesStoreId);

    const allResult = await t.run(async (ctx) =>
      getFinanceStores(ctx, ownerId, [], { scope: "all" }),
    );
    expect(allResult.map((s) => s._id)).toContain(granteesStoreId);
  });

  it("grantee still sees the owner's store (snapshot path is unchanged)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const ownersStoreId = await insertStore(t, {
      userId: ownerId,
      name: "Owner's store",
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
      storeId: ownersStoreId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceStores(ctx, granteeId, [], { scope: "all" }),
    );

    expect(result.map((s) => s._id)).toContain(ownersStoreId);
  });

  it("dedups when the same store is reachable through multiple paths", async () => {
    // The owner's own store is also used on the shared account.
    // The owner should see it exactly once.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const ownersStoreId = await insertStore(t, {
      userId: ownerId,
      name: "Owner's store",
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
      storeId: ownersStoreId,
    });

    const result = await t.run(async (ctx) =>
      getFinanceStores(ctx, ownerId, [], { scope: "all" }),
    );

    const matches = result.filter((s) => s._id === ownersStoreId);
    expect(matches.length).toBe(1);
  });
});
