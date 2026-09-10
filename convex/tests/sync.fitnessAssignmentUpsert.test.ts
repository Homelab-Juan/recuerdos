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

function assignmentInsert(params: {
  recordId: string;
  userId: Id<"users">;
  dayKey: string;
  routineId: Id<"fitness_routines">;
  now: number;
}) {
  return {
    tableName: "fitness_calendar_assignments",
    recordId: params.recordId,
    operation: "insert" as const,
    payload: {
      id: params.recordId,
      convexId: params.recordId,
      userId: params.userId,
      dayKey: params.dayKey,
      routineId: params.routineId,
      createdAt: params.now,
      updatedAt: params.now,
      syncedAt: null,
    },
    clientId: "client-1",
    clientTimestamp: params.now,
  };
}

async function setupUserWithRoutines(t: ReturnType<typeof convexTest>, now: number) {
  const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
  const routineA = (await t.run(async (ctx) =>
    ctx.db.insert("fitness_routines", { userId, name: "Morning", updatedAt: now }),
  )) as Id<"fitness_routines">;
  const routineB = (await t.run(async (ctx) =>
    ctx.db.insert("fitness_routines", { userId, name: "Evening", updatedAt: now }),
  )) as Id<"fitness_routines">;
  return { userId, routineA, routineB };
}

async function allAssignments(t: ReturnType<typeof convexTest>, userId: Id<"users">) {
  // Untyped ctx (same `as any` precedent as health.ensureTrackerConfig.test.ts):
  // convex-test's loose QueryCtx types the index builders against system
  // tables, so filter client-side instead of withIndex.
  const all = await t.run(async (ctx) =>
    (ctx as any).db.query("fitness_calendar_assignments").collect(),
  );
  return (all as { userId: unknown }[]).filter((d) => d.userId === userId) as unknown as {
    _id: Id<"fitness_calendar_assignments">;
    dayKey: string;
    routineId: Id<"fitness_routines">;
  }[];
}

describe("applyChanges fitness_calendar_assignments update-instead-of-insert (Proposal 1)", () => {
  it("heals a stray duplicate pushed in one batch: one row, last write wins, both ids map to the survivor", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const { userId, routineA, routineB } = await setupUserWithRoutines(t, now);

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        assignmentInsert({ recordId: "device-1-uuid", userId, dayKey: "2026-09-10", routineId: routineA, now }),
        assignmentInsert({ recordId: "device-2-uuid", userId, dayKey: "2026-09-10", routineId: routineB, now: now + 1 }),
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(expect.arrayContaining(["device-1-uuid", "device-2-uuid"]));

    const rows = await allAssignments(t, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].dayKey).toBe("2026-09-10");
    expect(rows[0].routineId).toBe(routineB);
    // Both client rows now resolve to the surviving server row.
    expect(result.insertIdMap["device-1-uuid"]).toBe(rows[0]._id);
    expect(result.insertIdMap["device-2-uuid"]).toBe(rows[0]._id);
  });

  it("turns a later duplicate insert into an update of the existing row", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const { userId, routineA, routineB } = await setupUserWithRoutines(t, now);

    const first = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [assignmentInsert({ recordId: "first-uuid", userId, dayKey: "2026-09-10", routineId: routineA, now })],
    });
    expect(first.rejected).toEqual([]);

    const second = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [assignmentInsert({ recordId: "second-uuid", userId, dayKey: "2026-09-10", routineId: routineB, now: now + 1 })],
    });
    expect(second.rejected).toEqual([]);

    const rows = await allAssignments(t, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].routineId).toBe(routineB);
    expect(second.insertIdMap["second-uuid"]).toBe(rows[0]._id);
    expect(second.insertIdMap["second-uuid"]).toBe(first.insertIdMap["first-uuid"]);
  });

  it("still creates separate rows for different days and rejects foreign userIds", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const { userId, routineA } = await setupUserWithRoutines(t, now);
    const otherUser = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        assignmentInsert({ recordId: "day-1", userId, dayKey: "2026-09-10", routineId: routineA, now }),
        assignmentInsert({ recordId: "day-2", userId, dayKey: "2026-09-11", routineId: routineA, now }),
        assignmentInsert({ recordId: "foreign", userId: otherUser, dayKey: "2026-09-10", routineId: routineA, now }),
      ],
    });

    expect(result.accepted).toEqual(expect.arrayContaining(["day-1", "day-2"]));
    expect(result.rejected).toEqual(["foreign"]);
    const rows = await allAssignments(t, userId);
    expect(rows).toHaveLength(2);
  });

  it("keeps the regular update path working", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const { userId, routineA, routineB } = await setupUserWithRoutines(t, now);

    const inserted = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [assignmentInsert({ recordId: "up-uuid", userId, dayKey: "2026-09-10", routineId: routineA, now })],
    });
    const serverId = inserted.insertIdMap["up-uuid"];

    const updated = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        {
          tableName: "fitness_calendar_assignments",
          recordId: serverId,
          operation: "update" as const,
          payload: { userId, dayKey: "2026-09-10", routineId: routineB, updatedAt: now + 5 },
          clientId: "client-1",
          clientTimestamp: now + 5,
        },
      ],
    });
    expect(updated.rejected).toEqual([]);

    const rows = await allAssignments(t, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].routineId).toBe(routineB);
  });
});
