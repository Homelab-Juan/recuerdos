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

function uuid() {
  return crypto.randomUUID();
}

describe("applyChanges share_grants watermark fanout", () => {
  it("bumps grantee watermark on insert", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userA,
        name: "Cuenta",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    // B's watermark starts at 0
    const beforeB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(beforeB.ts).toBe(0);

    // A pushes a share_grants insert via applyChanges
    const grantId = uuid();
    await t.withIdentity({ subject: userA }).mutation(api["sync/index"].applyChanges, {
      changes: [{
        tableName: "share_grants",
        recordId: grantId,
        operation: "insert",
        payload: {
          ownerId: userA,
          granteeId: userB,
          domain: "finance",
          resourceType: "account",
          resourceId: String(accountId),
          createdAt: now,
        },
        clientId: "",
        clientTimestamp: Date.now(),
      }],
    });

    // B's watermark should now be bumped (thanks to the fix)
    const afterB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(afterB.ts).toBeGreaterThan(0);
    expect(afterB.ownerTs[String(userA)]).toBeGreaterThan(0);
  });

  it("records deletion for grantee and bumps watermark on delete", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    // Seed: A grants B access to a dummy account
    const grantId = await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: "some-account",
        createdAt: now,
        updatedAt: now,
      })
    ) as Id<"share_grants">;

    const beforeB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});

    // A deletes the grant via applyChanges
    await t.withIdentity({ subject: userA }).mutation(api["sync/index"].applyChanges, {
      changes: [{
        tableName: "share_grants",
        recordId: grantId,
        operation: "delete",
        payload: { id: grantId },
        clientId: "",
        clientTimestamp: Date.now(),
      }],
    });

    // A deletion tombstone should exist for B
    const deletions = await t.run(async (ctx) =>
      ctx.db
        .query("sync_deletions")
        .withIndex("by_record", (q: any) =>
          q.eq("tableName", "share_grants").eq("recordId", grantId),
        )
        .collect()
    );
    const bTombstones = deletions.filter((d) => d.userId === String(userB));
    expect(bTombstones.length).toBeGreaterThanOrEqual(1);

    // B's watermark should be bumped
    const afterB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(afterB.ts).toBeGreaterThan(beforeB.ts);
  });

  it("does not double-bump when owner === grantee", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;

    const beforeA = await t
      .withIdentity({ subject: userA })
      .query(api.sync.watermark.watch, {});
    expect(beforeA.ts).toBe(0);

    // A shares with themselves (weird but shouldn't crash or double-bump)
    const grantId = uuid();
    await t.withIdentity({ subject: userA }).mutation(api["sync/index"].applyChanges, {
      changes: [{
        tableName: "share_grants",
        recordId: grantId,
        operation: "insert",
        payload: {
          ownerId: userA,
          granteeId: userA,
          domain: "finance",
          resourceType: "account",
          resourceId: "some-account",
          createdAt: Date.now(),
        },
        clientId: "",
        clientTimestamp: Date.now(),
      }],
    });

    // Watermark bumped once (by the generic caller bump), no double-bump from
    // grantee logic because the skip guard prevents it.
    const afterA = await t
      .withIdentity({ subject: userA })
      .query(api.sync.watermark.watch, {});
    expect(afterA.ts).toBeGreaterThan(0);
  });

  it("rejects insert where ownerId !== caller", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;

    const result = await t.withIdentity({ subject: userB }).mutation(api["sync/index"].applyChanges, {
      changes: [{
        tableName: "share_grants",
        recordId: uuid(),
        operation: "insert",
        payload: {
          ownerId: userA,
          granteeId: userB,
          domain: "finance",
          resourceType: "account",
          resourceId: "some-account",
          createdAt: Date.now(),
        },
        clientId: "",
        clientTimestamp: Date.now(),
      }],
    });

    expect(result.accepted).toHaveLength(0);
    expect(result.rejected).toHaveLength(1);
  });
});
