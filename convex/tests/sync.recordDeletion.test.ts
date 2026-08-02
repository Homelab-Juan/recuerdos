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

  const now = Date.now();
  const grantId = await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: owner,
      granteeId: grantee,
      domain: "finance",
      resourceType: "account",
      resourceId: "some-account",
      createdAt: now,
      updatedAt: now,
    }),
  ) as Id<"share_grants">;

  return { t, owner, grantee, grantId };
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

async function deleteGrantViaSync(
  t: TestContext["t"],
  owner: Id<"users">,
  grantId: string,
): Promise<void> {
  await asUser(t, owner).mutation(api.sync.index.applyChanges, {
    changes: [{
      tableName: "share_grants",
      recordId: grantId,
      operation: "delete",
      payload: { id: grantId },
      clientId: "",
      clientTimestamp: Date.now(),
    }],
  });
}

describe("recordDeletion tombstone dedup (Finding #11)", () => {
  it("records a tombstone for BOTH the owner and the grantee on revoke", async () => {
    const { t, owner, grantId } = await createTestContext();

    await deleteGrantViaSync(t, owner, grantId);

    const tombstones = await grantTombstones(t, grantId);

    // Before the fix, only ONE tombstone existed (the first recordDeletion
    // call won the (tableName, recordId) dedup and the second user's insert
    // was silently skipped). Both sides need their own row because pull reads
    // sync_deletions user-scoped via by_user_deletedAt.
    const ownerTombstones = tombstones.filter(
      (d) => d.userId === String(owner),
    );
    expect(ownerTombstones).toHaveLength(1);
    expect(tombstones).toHaveLength(2);
  });

  it("still dedupes repeated tombstones for the same user + record", async () => {
    const { t, owner, grantId } = await createTestContext();

    await deleteGrantViaSync(t, owner, grantId);
    // A second revoke is a no-op server-side (grant already gone), but the
    // tombstone must not duplicate rows.
    await deleteGrantViaSync(t, owner, grantId);

    const tombstones = await grantTombstones(t, grantId);
    expect(tombstones).toHaveLength(2); // still one per user, not four
  });
});
