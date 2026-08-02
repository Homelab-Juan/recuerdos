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

type TestHarness = ReturnType<typeof convexTest>;

async function insertAccount(
  t: TestHarness,
  ownerId: Id<"users">,
  name: string,
): Promise<Id<"finance_accounts">> {
  const now = Date.now();
  return (await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: ownerId,
      name,
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    })
  )) as Id<"finance_accounts">;
}

async function seedGrants(
  t: TestHarness,
  ownerId: Id<"users">,
  resourceId: string,
  grantees: Id<"users">[],
): Promise<void> {
  const now = Date.now();
  await t.run(async (ctx) => {
    for (const granteeId of grantees) {
      await ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "account",
        resourceId,
        createdAt: now,
      });
    }
  });
}

async function seedWatermarks(
  t: TestHarness,
  userIds: Id<"users">[],
  ts = 1_000,
): Promise<void> {
  await t.run(async (ctx) => {
    for (const userId of userIds) {
      await ctx.db.insert("sync_watermarks", { userId, ts });
    }
  });
}

async function watermarkTs(
  t: TestHarness,
  userId: Id<"users">,
): Promise<number> {
  const row = await t.run(async (ctx) =>
    (ctx.db as any)
      .query("sync_watermarks")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .first()
  );
  return row?.ts ?? 0;
}

async function setup() {
  const t = convexTest({ schema, modules });
  const userA = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
  const userB = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
  const userC = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
  const userD = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

  // userA owns accountA, shared with B and C. D is an unrelated user.
  const accountA = await insertAccount(t, userA, "Shared");
  await seedGrants(t, userA, String(accountA), [userB, userC]);
  await seedWatermarks(t, [userA, userB, userC, userD]);

  return { t, userA, userB, userC, userD, accountA };
}

describe("applyChanges transaction watermark fan-out", () => {
  it("notifies owner and both grantees on a grantee-originated insert", async () => {
    const { t, userA, userB, userC, userD, accountA } = await setup();

    const recordId = crypto.randomUUID();
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId,
            operation: "insert",
            payload: {
              userId: userA,
              accountId: accountA,
              amount: 75,
              kind: "expense",
              dayKey: "2026-08-01",
              occurredAt: 12,
              createdAt: 1_000,
              updatedAt: 1_000,
            },
            clientId: "",
            clientTimestamp: Date.now(),
          },
        ],
      });

    expect(result.accepted).toEqual([recordId]);
    expect(result.rejected).toEqual([]);

    const realId = result.insertIdMap[recordId];
    const stored = await t.run(async (ctx) =>
      ctx.db.get("finance_transactions", realId as Id<"finance_transactions">)
    );
    expect(stored?.userId).toBe(userA);
    expect(stored?.accountId).toBe(accountA);

    for (const u of [userA, userB, userC]) {
      expect(await watermarkTs(t, u)).toBeGreaterThan(1_000);
    }
    expect(await watermarkTs(t, userD)).toBe(1_000);
  });

  it("keeps owner-originated inserts fan-out compatible", async () => {
    const { t, userA, userB, userC, userD, accountA } = await setup();

    const recordId = crypto.randomUUID();
    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId,
            operation: "insert",
            payload: {
              userId: userA,
              accountId: accountA,
              amount: 10,
              kind: "expense",
              dayKey: "2026-08-02",
              occurredAt: 10,
              createdAt: 1_000,
              updatedAt: 1_000,
            },
            clientId: "",
            clientTimestamp: Date.now(),
          },
        ],
      });

    expect(result.accepted).toEqual([recordId]);

    for (const u of [userA, userB, userC]) {
      expect(await watermarkTs(t, u)).toBeGreaterThan(1_000);
    }
    expect(await watermarkTs(t, userD)).toBe(1_000);
  });

  it("notifies the resource grantees on an owner update", async () => {
    const { t, userA, userB, userC, userD, accountA } = await setup();

    const realId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId: accountA,
        amount: 75,
        kind: "expense",
        occurredAt: 12,
        dayKey: "2026-08-01",
        createdAt: 1_000,
        updatedAt: 1_000,
      })
    );

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: String(realId),
            operation: "update",
            payload: { amount: 80 },
            clientId: "",
            clientTimestamp: Date.now(),
          },
        ],
      });

    expect(result.accepted).toEqual([String(realId)]);

    const stored = await t.run(async (ctx) =>
      ctx.db.get("finance_transactions", realId)
    );
    expect(stored?.amount).toBe(80);

    for (const u of [userA, userB, userC]) {
      expect(await watermarkTs(t, u)).toBeGreaterThan(1_000);
    }
    expect(await watermarkTs(t, userD)).toBe(1_000);
  });

  it("notifies the resource grantees on an owner delete", async () => {
    const { t, userA, userB, userC, userD, accountA } = await setup();

    const realId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId: accountA,
        amount: 75,
        kind: "expense",
        occurredAt: 12,
        dayKey: "2026-08-01",
        createdAt: 1_000,
        updatedAt: 1_000,
      })
    );

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: String(realId),
            operation: "delete",
            payload: { id: String(realId) },
            clientId: "",
            clientTimestamp: Date.now(),
          },
        ],
      });

    expect(result.accepted).toEqual([String(realId)]);

    const stored = await t.run(async (ctx) =>
      ctx.db.get("finance_transactions", realId)
    );
    expect(stored).toBeNull();

    for (const u of [userA, userB, userC]) {
      expect(await watermarkTs(t, u)).toBeGreaterThan(1_000);
    }
    expect(await watermarkTs(t, userD)).toBe(1_000);
  });

  it("does not fan out to an unrelated account's grantees", async () => {
    const { t, userA, userB, userC, userD, accountA } = await setup();

    // A second account owned by A, shared with B and D. D is a grantee of
    // this unrelated account only, never of accountA.
    const otherAccount = await insertAccount(t, userA, "Unrelated");
    await seedGrants(t, userA, String(otherAccount), [userB, userD]);

    const recordId = crypto.randomUUID();
    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId,
            operation: "insert",
            payload: {
              userId: userA,
              accountId: accountA,
              amount: 5,
              kind: "expense",
              dayKey: "2026-08-03",
              occurredAt: 5,
              createdAt: 1_000,
              updatedAt: 1_000,
            },
            clientId: "",
            clientTimestamp: Date.now(),
          },
        ],
      });

    expect(result.accepted).toEqual([recordId]);

    for (const u of [userA, userB, userC]) {
      expect(await watermarkTs(t, u)).toBeGreaterThan(1_000);
    }
    expect(await watermarkTs(t, userD)).toBe(1_000);
  });
});
