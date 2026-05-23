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

type TestContext = Awaited<ReturnType<typeof createTestContext>>;

async function createTestContext() {
  const t = convexTest({ schema, modules });
  const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));

  const accountId = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_accounts", {
      userId: owner,
      groupId: undefined,
      name: "Shared account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
      order: 0,
    });
  });

  const grantRoot = {
    domainId: "finance",
    entityType: "account",
    entityId: accountId,
  };

  return { t, owner, grantee, otherUser, accountId, grantRoot };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

async function listGrantRows(t: TestContext["t"]) {
  return await t.run(async (ctx) => {
    return await ctx.db.query("social_share_grants").take(50);
  });
}

describe("finance sharing grants", () => {
  it("creates a finance grant and lists it for the shared account", async () => {
    const { t, owner, grantee, grantRoot } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: grantRoot,
    });

    const grantsForEntity = await ownerClient.query(api.social.grants.listGrantsForFinanceEntity, {
      root: grantRoot,
    });
    const grantsCreatedByOwner = await ownerClient.query(api.social.grants.listGrantsCreatedByUser, {});

    expect(created).toMatchObject({
      created: true,
      grantId: expect.any(String),
    });
    expect(grantsForEntity).toEqual([
      expect.objectContaining({
        grantId: created.grantId,
        ownerId: owner,
        granterId: owner,
        granteeId: grantee,
        root: grantRoot,
        isActive: true,
      }),
    ]);
    expect(grantsCreatedByOwner).toEqual([
      expect.objectContaining({
        grantId: created.grantId,
        granteeId: grantee,
        root: grantRoot,
        isActive: true,
      }),
    ]);
  });

  it("returns the existing active grant for duplicate creates", async () => {
    const { t, owner, grantee, grantRoot } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const first = await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: grantRoot,
    });
    const second = await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: grantRoot,
    });

    const rows = await listGrantRows(t);

    expect(first).toMatchObject({ created: true });
    expect(second).toMatchObject({ created: false, grantId: first.grantId });
    expect(rows.filter((row) => row.granteeId === grantee && row.root.entityId === grantRoot.entityId)).toHaveLength(1);
  });

  it("rejects self grants", async () => {
    const { t, owner, grantRoot } = await createTestContext();
    const ownerClient = asUser(t, owner);

    await expect(
      ownerClient.mutation(api.social.grants.createFinanceGrant, {
        granteeId: owner,
        root: grantRoot,
      }),
    ).rejects.toThrow(/yourself/i);
  });

  it("rejects grants from non-owners", async () => {
    const { t, owner, otherUser, grantRoot } = await createTestContext();
    const otherClient = asUser(t, otherUser);

    await expect(
      otherClient.mutation(api.social.grants.createFinanceGrant, {
        granteeId: owner,
        root: grantRoot,
      }),
    ).rejects.toThrow(/not authorized/i);
  });

  it("lists only active grants and excludes revoked rows", async () => {
    const { t, owner, grantee, grantRoot } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: grantRoot,
    });

    await ownerClient.mutation(api.social.revocations.revokeGrant, {
      grantTable: "social_share_grants",
      grantId: created.grantId,
    });

    const grantsForEntity = await ownerClient.query(api.social.grants.listGrantsForFinanceEntity, {
      root: grantRoot,
    });
    const grantsCreatedByOwner = await ownerClient.query(api.social.grants.listGrantsCreatedByUser, {});

    expect(grantsForEntity).toEqual([]);
    expect(grantsCreatedByOwner).toEqual([]);
  });

  it("lists multiple active grants for the same account", async () => {
    const { t, owner, grantee, otherUser, grantRoot } = await createTestContext();
    const ownerClient = asUser(t, owner);

    await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: grantRoot,
    });
    await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: otherUser,
      root: grantRoot,
    });

    const grantsForEntity = await ownerClient.query(api.social.grants.listGrantsForFinanceEntity, {
      root: grantRoot,
    });

    expect(grantsForEntity).toHaveLength(2);
    expect(new Set(grantsForEntity.map((grant) => grant.granteeId))).toEqual(new Set([grantee, otherUser]));
  });
});
