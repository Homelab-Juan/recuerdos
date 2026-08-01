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

  const accountId = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_accounts", {
      userId: owner,
      name: "Shared account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  return { t, owner, grantee, accountId };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

async function grantTombstones(
  t: TestContext["t"],
  grantId: string,
): Promise<Array<{ userId: string; tableName: string; recordId: string }>> {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("sync_deletions")
      .withIndex("by_record", (q: any) =>
        q.eq("tableName", "share_grants").eq("recordId", grantId),
      )
      .collect();
  });
}

describe("recordDeletion tombstone dedup (Finding #11)", () => {
  it("records a tombstone for BOTH the owner and the grantee on revoke", async () => {
    const { t, owner, grantee, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(
      api.finance.grants.createShareGrant,
      {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
      },
    );
    const grantId = created.grantId;

    await ownerClient.mutation(api.finance.grants.revokeShareGrant, {
      grantId,
    });

    const tombstones = await grantTombstones(t, grantId);

    // Before the fix, only ONE tombstone existed (the first recordDeletion
    // call won the (tableName, recordId) dedup and the second user's insert
    // was silently skipped). Both sides need their own row because pull reads
    // sync_deletions user-scoped via by_user_deletedAt.
    const ownerTombstones = tombstones.filter(
      (d) => d.userId === String(owner),
    );
    const granteeTombstones = tombstones.filter(
      (d) => d.userId === String(grantee),
    );

    expect(ownerTombstones).toHaveLength(1);
    expect(granteeTombstones).toHaveLength(1);
    expect(tombstones).toHaveLength(2);
  });

  it("still dedupes repeated tombstones for the same user + record", async () => {
    const { t, owner, grantee, accountId } = await createTestContext();
    const ownerClient = asUser(t, owner);

    const created = await ownerClient.mutation(
      api.finance.grants.createShareGrant,
      {
        granteeId: grantee,
        resourceType: "account",
        resourceId: accountId,
      },
    );
    const grantId = created.grantId;

    await ownerClient.mutation(api.finance.grants.revokeShareGrant, {
      grantId,
    });
    // A second revoke is a no-op server-side (grant already gone), but the
    // tombstone must not duplicate rows.
    await ownerClient.mutation(api.finance.grants.revokeShareGrant, {
      grantId,
    });

    const tombstones = await grantTombstones(t, grantId);
    expect(tombstones).toHaveLength(2); // still one per user, not four
  });
});
