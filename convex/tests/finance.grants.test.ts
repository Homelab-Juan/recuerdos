/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const financeGrantsApi = api as any;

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
      name: "Shared account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  return { t, owner, grantee, otherUser, accountId };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

async function listGrantRows(t: TestContext["t"]) {
  return await t.run(async (ctx) => {
    return await ctx.db.query("share_grants").take(50);
  });
}

describe("finance sharing grants", () => {
  it("creates a finance grant and lists it for the shared account", async () => {
    const { t, owner, grantee, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: grantee,
      resourceType: "account",
      resourceId: accountId,
    });

    const grantsForEntity = await ownerClient.query(financeGrantsApi["finance/grants"].listGrantsForEntity, {
      resourceType: "account",
      resourceId: accountId,
    });
    const grantsCreatedByOwner = await ownerClient.query(financeGrantsApi["finance/grants"].listMyGrants, {});

    expect(created).toMatchObject({
      created: true,
      grantId: expect.any(String),
    });
    expect(grantsForEntity).toEqual([
      expect.objectContaining({
        grantId: created.grantId,
        ownerId: owner,
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
      }),
    ]);
    expect(grantsCreatedByOwner).toEqual([
      expect.objectContaining({
        grantId: created.grantId,
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
      }),
    ]);
  });

  it("returns the existing active grant for duplicate creates", async () => {
    const { t, owner, grantee, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const first = await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: grantee,
      resourceType: "account",
      resourceId: accountId,
    });
    const second = await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: grantee,
      resourceType: "account",
      resourceId: accountId,
    });

    const rows = await listGrantRows(t);

    expect(first).toMatchObject({ created: true });
    expect(second).toMatchObject({ created: false, grantId: first.grantId });
    expect(rows.filter((row) => row.granteeId === grantee && row.resourceId === accountId)).toHaveLength(1);
  });

  it("rejects self grants", async () => {
    const { t, owner, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    await expect(
      ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: owner,
        resourceType: "account",
        resourceId: accountId,
      }),
    ).rejects.toThrow(/social_grant_self/i);
  });

  it("rejects grants from non-owners", async () => {
    const { t, owner, otherUser, accountId } = await createTestContext();
    const otherClient = asUser(t, otherUser);

    await expect(
      otherClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
        granteeId: owner,
        resourceType: "account",
        resourceId: accountId,
      }),
    ).rejects.toThrow(/no_access/i);
  });

  it("lists only active grants and excludes revoked rows", async () => {
    const { t, owner, grantee, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: grantee,
      resourceType: "account",
      resourceId: accountId,
    });

    await ownerClient.mutation(financeGrantsApi["finance/grants"].revokeShareGrant, {
      grantId: created.grantId,
    });

    const grantsForEntity = await ownerClient.query(financeGrantsApi["finance/grants"].listGrantsForEntity, {
      resourceType: "account",
      resourceId: accountId,
    });
    const grantsCreatedByOwner = await ownerClient.query(financeGrantsApi["finance/grants"].listMyGrants, {});

    expect(grantsForEntity).toEqual([]);
    expect(grantsCreatedByOwner).toEqual([]);
  });

  it("lists multiple active grants for the same account", async () => {
    const { t, owner, grantee, otherUser, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: grantee,
      resourceType: "account",
      resourceId: accountId,
    });
    await ownerClient.mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: otherUser,
      resourceType: "account",
      resourceId: accountId,
    });

    const grantsForEntity = await ownerClient.query(financeGrantsApi["finance/grants"].listGrantsForEntity, {
      resourceType: "account",
      resourceId: accountId,
    });

    expect(grantsForEntity).toHaveLength(2);
      expect(new Set(grantsForEntity.map((grant: { granteeId: Id<'users'> }) => grant.granteeId))).toEqual(new Set([grantee, otherUser]));
  });
});
