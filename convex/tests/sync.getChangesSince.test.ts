/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "../_generated/api";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

describe("sync.getChangesSinceImpl", () => {
  it("returns only the caller's rows (user-scoped), not other users'", async () => {
    const t = convexTest({ schema, modules });

    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const now = Date.now();
    const accountA = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userA,
        name: "Cash A",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userB,
        name: "Cash B",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      }),
    );

    // Seed transactions for both users — enough that a global scan would
    // easily pick up B's rows if user scoping were broken.
    for (let i = 0; i < 5; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId: userA,
          accountId: accountA,
          amount: 10 + i,
          kind: "expense",
          occurredAt: now,
          dayKey: "2026-07-01",
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    const accountB = await t.run(async (ctx) =>
      ctx.db
        .query("finance_accounts")
        .withIndex("by_userId", (q) => q.eq("userId", userB))
        .first(),
    );
    for (let i = 0; i < 20; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId: userB,
          accountId: accountB!._id,
          amount: 100 + i,
          kind: "expense",
          occurredAt: now,
          dayKey: "2026-07-01",
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    // Walk the full pull for user A.
    const seenTxIds = new Set<string>();
    let cursor: string | null = null;
    let hasMore = true;
    let pages = 0;
    while (hasMore && pages < 50) {
      pages++;
      const page: {
        results: Array<{ tableName: string; convexId: string; payload: any }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userA })
        .query(internal.sync.index.getChangesSinceImpl, {
          since: 0,
          cursor,
          batchSize: 50,
        });

      for (const row of page.results) {
        if (row.tableName === "finance_transactions") {
          seenTxIds.add(row.convexId);
          expect(row.payload.userId).toBe(userA);
        }
        if (row.tableName === "finance_accounts") {
          expect(row.payload.userId).toBe(userA);
        }
      }
      cursor = page.cursor;
      hasMore = page.hasMore;
    }

    expect(seenTxIds.size).toBe(5);
  });

  it("includes updates via updatedAt when _creationTime is older than since", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    // Point `since` after the row's _creationTime so only updatedAt can match.
    const creationTime = await t.run(async (ctx) => {
      const doc = await ctx.db.get(accountId);
      return doc!._creationTime;
    });
    const since = creationTime + 1_000;
    await t.run(async (ctx) => {
      await ctx.db.patch(accountId, {
        name: "Checking renamed",
        updatedAt: since + 1_000,
      });
    });

    const all: Array<{ tableName: string; payload: any }> = [];
    let cursor: string | null = null;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard < 40) {
      guard++;
      const next: {
        results: Array<{ tableName: string; payload: any }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, {
          since,
          cursor,
          batchSize: 50,
        });
      all.push(...next.results);
      cursor = next.cursor;
      hasMore = next.hasMore;
    }

    const accounts = all.filter((r) => r.tableName === "finance_accounts");
    expect(accounts.length).toBe(1);
    expect(accounts[0].payload.name).toBe("Checking renamed");
  });

  it("zero-change pull: range pushdown returns empty when since is after all data", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    // Seed across all three strategy kinds: updatedAt, _creationTime, and child tables
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId, name: "C", type: "checking", currency: "EUR",
        initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId, accountId, amount: 10, kind: "expense", occurredAt: now,
        dayKey: "2026-07-01", createdAt: now, updatedAt: now,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("health_trackers", {
        userId, type: "weight", name: "Scale", enabled: true, sortOrder: 0, config: {},
        updatedAt: now,
      }),
    );
    const routineId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "R", updatedAt: now }),
    );
    const exId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_exercises", {
        routineId, name: "E", sets: 3, reps: 10, order: 1, updatedAt: now,
      }),
    );

    // Pull with since set to far future → zero changes expected.
    // Because of the maxEmptyTables=6 batching, we must drain until hasMore=false.
    const future = now + 86_400_000;
    let cur: string | null = null;
    let totalRows = 0;
    for (let i = 0; i < 10; i++) {
      const page: {
        results: Array<{ tableName: string }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, { since: future, cursor: cur });
      totalRows += page.results.length;
      cur = page.cursor;
      if (!page.hasMore) break;
    }
    expect(totalRows).toBe(0);

    // Pull with since=0 → all rows returned (paginate to drain all tables)
    cur = null;
    const seenTables = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const page: {
        results: Array<{ tableName: string }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, { since: 0, cursor: cur });
      for (const r of page.results) seenTables.add(r.tableName);
      cur = page.cursor;
      if (!page.hasMore) break;
    }
    expect(seenTables.has("finance_accounts")).toBe(true);
    expect(seenTables.has("finance_transactions")).toBe(true);
    expect(seenTables.has("health_trackers")).toBe(true);
    expect(seenTables.has("fitness_routines")).toBe(true);
    expect(seenTables.has("fitness_exercises")).toBe(true);
  });

  it("returns empty for unauthenticated callers", async () => {
    const t = convexTest({ schema, modules });
    const page = await t.query(internal.sync.index.getChangesSinceImpl, {
      since: 0,
      cursor: null,
    });
    expect(page.results).toEqual([]);
    expect(page.hasMore).toBe(false);
  });

  it("derives serverTimestamp from the row's own updatedAt (app-wide)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const updatedAt = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Timestamped",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: updatedAt,
        updatedAt,
      }),
    );

    const rows: Array<{ tableName: string; convexId: string; serverTimestamp: number }> = [];
    let cursor: string | null = null;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard++ < 20) {
      const page: {
        results: Array<{ tableName: string; convexId: string; serverTimestamp: number }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, {
          since: 0,
          cursor,
          batchSize: 50,
        });
      rows.push(...page.results);
      cursor = page.cursor;
      hasMore = page.hasMore;
    }

    const row = rows.find(
      (r) => r.tableName === "finance_accounts" && r.convexId === accountId,
    );
    expect(row).toBeDefined();
    expect(row!.serverTimestamp).toBe(updatedAt);
  });

  it("stamps serverTimestamp with an old updatedAt, not query time (cursor must not skip it)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    // Deliberately older than any pull overlap: a query-time cursor stamped
    // at pull time would permanently skip this row on retry.
    const updatedAt = 1_000_000_000_000;

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Old row",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: updatedAt,
        updatedAt,
      }),
    );

    const rows: Array<{ tableName: string; convexId: string; serverTimestamp: number }> = [];
    let cursor: string | null = null;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard++ < 20) {
      const page: {
        results: Array<{ tableName: string; convexId: string; serverTimestamp: number }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, {
          since: 0,
          cursor,
          batchSize: 50,
        });
      rows.push(...page.results);
      cursor = page.cursor;
      hasMore = page.hasMore;
    }

    const row = rows.find(
      (r) => r.tableName === "finance_accounts" && r.convexId === accountId,
    );
    expect(row).toBeDefined();
    expect(row!.serverTimestamp).toBe(updatedAt);
  });

  it("stamps delete tombstones with deletedAt, not query time", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const deletedAt = 1_000_000_000_000;

    await t.run(async (ctx) =>
      ctx.db.insert("sync_deletions", {
        userId,
        tableName: "finance_accounts",
        recordId: "dead-beef",
        deletedAt,
      }),
    );

    const rows: Array<{
      tableName: string;
      convexId: string;
      operation: string;
      serverTimestamp: number;
    }> = [];
    let cursor: string | null = null;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard++ < 40) {
      const page: {
        results: Array<{
          tableName: string;
          convexId: string;
          operation: string;
          serverTimestamp: number;
        }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, {
          since: 0,
          cursor,
          batchSize: 50,
        });
      rows.push(...page.results);
      cursor = page.cursor;
      hasMore = page.hasMore;
    }

    const row = rows.find(
      (r) => r.tableName === "finance_accounts" && r.convexId === "dead-beef",
    );
    expect(row).toBeDefined();
    expect(row!.operation).toBe("delete");
    expect(row!.serverTimestamp).toBe(deletedAt);
  });
});
