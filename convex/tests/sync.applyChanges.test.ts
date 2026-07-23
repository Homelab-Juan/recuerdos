/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

describe("applyChanges", () => {
  it("accepts a valid insert for finance_transactions", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "test-tx-1",
            operation: "insert" as const,
            payload: {
              userId,
              accountId,
              amount: 50,
              kind: "income",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual(["test-tx-1"]);
    expect(result.rejected).toEqual([]);
  });

  it("rejects an insert with wrong userId", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userA,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "test-tx-1",
            operation: "insert" as const,
            payload: {
              userId: userB,
              accountId,
              amount: 50,
              kind: "income",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["test-tx-1"]);
  });

  it("rejects an unknown table name", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "nonexistent_table",
            recordId: "test-1",
            operation: "insert" as const,
            payload: { userId },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["test-1"]);
  });

  it("accepts an update on an existing doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const docId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Groceries",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_categories",
            recordId: docId,
            operation: "update" as const,
            payload: { name: "Food" },
            clientId: "client-1",
            clientTimestamp: now + 1000,
          },
        ],
      });

    expect(result.accepted).toEqual([docId]);
    expect(result.rejected).toEqual([]);

    const updated = await t.run(async (ctx) => ctx.db.get(docId));
    expect(updated!.name).toBe("Food");
  });

  it("rejects an update on a nonexistent doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_categories",
            recordId: "nonexistent-id",
            operation: "update" as const,
            payload: { name: "Food" },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["nonexistent-id"]);
  });

  it("deletes an existing doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const docId = await t.run(async (ctx) =>
      ctx.db.insert("finance_stores", {
        userId,
        name: "Supermarket",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_stores",
            recordId: docId,
            operation: "delete" as const,
            payload: {},
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([docId]);
    expect(result.rejected).toEqual([]);

    const deleted = await t.run(async (ctx) => ctx.db.get(docId));
    expect(deleted).toBeNull();
  });

  it("handles a mixed batch with interleaved accept/reject (P2 regression test)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          // Item 0: unknown table → rejected
          {
            tableName: "unknown_table",
            recordId: "item-0",
            operation: "insert" as const,
            payload: { userId },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 1: valid account insert → accepted
          {
            tableName: "finance_accounts",
            recordId: "item-1",
            operation: "insert" as const,
            payload: {
              userId,
              name: "Savings",
              type: "savings",
              currency: "EUR",
              initialBalance: 0,
              currentBalance: 0,
              createdAt: now,
              updatedAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 2: nonexistent update → rejected
          {
            tableName: "finance_accounts",
            recordId: "k17ed979pchh074bpyya7rwpsh8199cb",
            operation: "update" as const,
            payload: { name: "Nope" },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 3: valid category insert → accepted
          {
            tableName: "finance_categories",
            recordId: "item-3",
            operation: "insert" as const,
            payload: {
              userId,
              name: "New Cat",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(new Set(result.accepted)).toEqual(new Set(["item-1", "item-3"]));
    expect(new Set(result.rejected)).toEqual(new Set(["item-0", "k17ed979pchh074bpyya7rwpsh8199cb"]));
  });

  it("accepts inserts for the three newly registered tables (P1)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Test Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-02-01",
        remainingPrincipal: 1200,
        createdAt: now,
        updatedAt: now,
      })
    );

    const txId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_split_items",
            recordId: "split-1",
            operation: "insert" as const,
            payload: {
              transactionId: txId,
              userId,
              order: 0,
              amount: 25,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          {
            tableName: "finance_notifications",
            recordId: "notif-1",
            operation: "insert" as const,
            payload: {
              userId,
              kind: "loan_rate_review",
              loanId,
              dayKey: "2026-07-01",
              createdAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          {
            tableName: "share_grants",
            recordId: "grant-1",
            operation: "insert" as const,
            payload: {
              ownerId: userId,
              granteeId: otherUser,
              domain: "finance",
              resourceType: "budget",
              resourceId: "budget-1",
              createdAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(new Set(result.accepted)).toEqual(new Set(["split-1", "notif-1", "grant-1"]));
    expect(result.rejected).toEqual([]);
  });

  it("rejects share_grants insert when ownerId != caller", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "share_grants",
            recordId: "grant-1",
            operation: "insert" as const,
            payload: {
              ownerId: userB,
              granteeId: otherUser,
              domain: "finance",
              resourceType: "budget",
              resourceId: "budget-1",
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["grant-1"]);
  });

  // ── Regression test: 6 tables with Drizzle-only fields in payload ──
  // These tables have Local-first Drizzle fields (id, createdAt, updatedAt,
  // syncedAt, convexId) that are NOT in the Convex schema. The applyChanges
  // handler must strip them before ctx.db.insert(). Fitness_exercises also
  // has userId (Drizzle-only, Convex derives ownership via routine) and
  // fitness_routines has exercises (local JSON cache column).
  // See Step 0a of the sync optimization audit for the per-table strip list.
  describe.each([
    ["fitness_routines", ["userId", "name", "exercises", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
    ["fitness_exercises",  ["userId", "routineId", "name", "sets", "reps", "order", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
    ["fitness_calendar_assignments", ["userId", "dayKey", "routineId", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
    ["fitness_workout_logs", ["userId", "exerciseId", "dayKey", "setNumber", "reps", "weight", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
    ["fitness_exercise_notes", ["userId", "exerciseId", "dayKey", "notes", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
    ["health_trackers", ["userId", "type", "name", "enabled", "sortOrder", "config", "createdAt", "updatedAt", "syncedAt", "convexId", "_id", "_creationTime"] as const],
  ] as const)("regression: Drizzle-field insert to $table_name", (tableName, payloadKeys) => {
    it(`accepts insert with Drizzle-only fields in payload`, async () => {
      const t = convexTest({ schema, modules });
      const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
      const now = Date.now();

      // Seed parent data where needed
      let routineId: string | undefined;
      let exerciseId: string | undefined;
      if (tableName === "fitness_exercises" || tableName === "fitness_calendar_assignments") {
        routineId = await t.run(async (ctx) =>
          ctx.db.insert("fitness_routines", { userId, name: "Test Routine" })
        );
      }
      if (tableName === "fitness_workout_logs" || tableName === "fitness_exercise_notes") {
        routineId = await t.run(async (ctx) =>
          ctx.db.insert("fitness_routines", { userId, name: "Parent Routine" })
        );
        exerciseId = await t.run(async (ctx) =>
          ctx.db.insert("fitness_exercises", {
            routineId: routineId! as Id<"fitness_routines">,
            name: "Test Exercise",
            sets: 3,
            reps: 10,
            order: 1,
          })
        );
      }

      // Build a payload with ALL fields the local Drizzle row would have
      const payload: Record<string, unknown> = {};
      for (const key of payloadKeys) {
        if (key === "userId" || key === "_id") {
          payload[key] = userId;
        } else if ((key as string) === "ownerId") {
          payload[key] = userId;
        } else if (key === "routineId") {
          payload[key] = routineId!;
        } else if (key === "exerciseId") {
          payload[key] = exerciseId ?? (routineId ?? "ex-mock");
        } else if (key === "dayKey") {
          payload[key] = "2026-07-17";
        } else if (key === "name") {
          payload[key] = "Test Name";
        } else if (key === "type") {
          payload[key] = "measurement";
        } else if (key === "enabled") {
          payload[key] = true;
        } else if (key === "sortOrder") {
          payload[key] = 0;
        } else if (key === "config") {
          payload[key] = {};
        } else if (key === "sets") {
          payload[key] = 3;
        } else if (key === "reps") {
          payload[key] = 10;
        } else if (key === "order") {
          payload[key] = 1;
        } else if (key === "weight") {
          payload[key] = 50;
        } else if (key === "setNumber") {
          payload[key] = 1;
        } else if (key === "notes") {
          payload[key] = "test note";
        } else if (key === "exercises") {
          payload[key] = [];
        } else if (key === "_creationTime") {
          payload[key] = now;
        } else if (key === "createdAt" || key === "updatedAt" || key === "syncedAt" || key === "convexId") {
          payload[key] = now;
        }
      }

      const recordId = `regression-${tableName}-${now}`;
      const result = await t
        .withIdentity({ subject: userId })
        .mutation(api.sync.index.applyChanges, {
          changes: [{
            tableName,
            recordId,
            operation: "insert" as const,
            payload,
            clientId: "regression-test",
            clientTimestamp: now,
          }],
        });

      // BEFORE THE FIX: this is expected to fail with Convex "extra field"
      // rejection, causing the change to be REJECTED (in the catch block).
      // AFTER THE FIX: the Drizzle fields are stripped and the insert
      // succeeds — accepted will contain recordId.
      expect(result.accepted).toContain(recordId);
    });
  });

  it("sets updatedAt on fitness_exercises insert so the row is pullable", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const routineId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Test Routine" })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "fitness_exercises",
            recordId: "ex-1",
            operation: "insert" as const,
            payload: {
              routineId,
              name: "Push Up",
              sets: 3,
              reps: 10,
              order: 1,
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual(["ex-1"]);

    const exercise = await t.run(async (ctx) =>
      ctx.db
        .query("fitness_exercises")
        .withIndex("by_routine_updatedAt", (q) => q.eq("routineId", routineId))
        .unique(),
    );
    expect(exercise).toBeDefined();
    expect(exercise!.updatedAt).toBeGreaterThan(0);

    // Drain all pull pages — getChangesSinceImpl returns one table per page.
    const seen: Array<{ tableName: string; convexId: string }> = [];
    let cursor: string | null = null;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard++ < 20) {
      const page: {
        results: Array<{ tableName: string; convexId: string; payload: any }>;
        cursor: string | null;
        hasMore: boolean;
      } = await t
        .withIdentity({ subject: userId })
        .query(internal.sync.index.getChangesSinceImpl, {
          since: 0,
          cursor,
          batchSize: 50,
        });
      seen.push(...page.results);
      cursor = page.cursor;
      hasMore = page.hasMore;
    }
    expect(
      seen.some(
        (r) =>
          r.tableName === "fitness_exercises" && r.convexId === exercise!._id,
      ),
    ).toBe(true);
  });

  it("validates ownership on update/delete for share_grants", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    // userA creates a grant
    const grantId = await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: otherUser,
        domain: "finance",
        resourceType: "account",
        resourceId: "acc-1",
        createdAt: now,
      })
    );

    // userB tries to delete it → should reject
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "share_grants",
            recordId: grantId,
            operation: "delete" as const,
            payload: {},
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([grantId]);
  });
});
