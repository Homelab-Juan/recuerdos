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

function trackerInsert(params: {
  recordId: string;
  userId: Id<"users">;
  type: "weight" | "steps" | "calories" | "medication" | "measurement";
  now: number;
  config?: Record<string, unknown>;
}) {
  return {
    tableName: "health_trackers",
    recordId: params.recordId,
    operation: "insert" as const,
    payload: {
      id: params.recordId,
      convexId: params.recordId,
      userId: params.userId,
      type: params.type,
      name: params.type,
      enabled: true,
      sortOrder: 0,
      config: params.config ?? {},
      createdAt: params.now,
      updatedAt: params.now,
      syncedAt: null,
    },
    clientId: "client-1",
    clientTimestamp: params.now,
  };
}

async function allTrackers(t: ReturnType<typeof convexTest>, userId: Id<"users">) {
  // Untyped ctx (same `as any` precedent as health.ensureTrackerConfig.test.ts):
  // convex-test's loose QueryCtx types the index builders against system
  // tables, so filter client-side instead of withIndex.
  const all = await t.run(async (ctx) => (ctx as any).db.query("health_trackers").collect());
  return (all as { userId: unknown }[]).filter((d) => d.userId === userId) as unknown as {
    _id: Id<"health_trackers">;
    type: string;
    config: unknown;
  }[];
}

describe("applyChanges health_trackers update-instead-of-insert (Proposal 2)", () => {
  it("heals a stray duplicate pushed in one batch: one tracker, last write wins, both ids map to the survivor", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        trackerInsert({ recordId: "device-1-uuid", userId, type: "weight", now, config: { unit: "kg" } }),
        trackerInsert({ recordId: "device-2-uuid", userId, type: "weight", now: now + 1, config: { unit: "kg", goalWeight: 70 } }),
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(expect.arrayContaining(["device-1-uuid", "device-2-uuid"]));

    const rows = await allTrackers(t, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("weight");
    expect(rows[0].config).toMatchObject({ unit: "kg", goalWeight: 70 });
    expect(result.insertIdMap["device-1-uuid"]).toBe(rows[0]._id);
    expect(result.insertIdMap["device-2-uuid"]).toBe(rows[0]._id);
  });

  it("turns a later duplicate insert into an update of the existing tracker", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const first = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [trackerInsert({ recordId: "first-uuid", userId, type: "steps", now })],
    });
    expect(first.rejected).toEqual([]);

    const second = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [trackerInsert({ recordId: "second-uuid", userId, type: "steps", now: now + 1, config: { defaultDailyGoalSteps: 8000 } })],
    });
    expect(second.rejected).toEqual([]);

    const rows = await allTrackers(t, userId);
    expect(rows).toHaveLength(1);
    expect(second.insertIdMap["second-uuid"]).toBe(rows[0]._id);
    expect(second.insertIdMap["second-uuid"]).toBe(first.insertIdMap["first-uuid"]);
  });

  it("resolves same-batch dependent rows (events) to the surviving tracker", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        trackerInsert({ recordId: "tracker-a", userId, type: "medication", now }),
        // A second device's duplicate setup arrives in the same batch…
        trackerInsert({ recordId: "tracker-b", userId, type: "medication", now: now + 1 }),
        // …and an event references the duplicate's client id.
        {
          tableName: "health_events",
          recordId: "event-1",
          operation: "insert" as const,
          payload: {
            userId,
            trackerId: "tracker-b",
            trackerType: "medication",
            occurredAt: now,
            dayKey: "2026-09-10",
            data: { entryType: "health", subType: "injection", payload: { medication: "T", doseMg: 10, site: "abdomen", cycleLength: 7 } },
            createdAt: now,
            updatedAt: now,
          },
          clientId: "client-1",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    const rows = await allTrackers(t, userId);
    expect(rows).toHaveLength(1);
    const survivorId = rows[0]._id;
    expect(result.insertIdMap["tracker-a"]).toBe(survivorId);
    expect(result.insertIdMap["tracker-b"]).toBe(survivorId);

    const event = await t.run(async (ctx) =>
      (ctx as any).db.get("health_events", result.insertIdMap["event-1"]),
    );
    // The event follows the duplicate's mapping onto the survivor — no phantom trackerId.
    expect(event?.trackerId).toBe(survivorId);
  });

  it("still creates separate trackers per type and rejects foreign userIds", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
    const otherUser = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        trackerInsert({ recordId: "w1", userId, type: "weight", now }),
        trackerInsert({ recordId: "s1", userId, type: "steps", now }),
        trackerInsert({ recordId: "foreign", userId: otherUser, type: "weight", now }),
      ],
    });

    expect(result.accepted).toEqual(expect.arrayContaining(["w1", "s1"]));
    expect(result.rejected).toEqual(["foreign"]);
    const rows = await allTrackers(t, userId);
    expect(rows).toHaveLength(2);
  });

  it("keeps the regular update path working", async () => {
    const t = convexTest({ schema, modules });
    const now = Date.now();
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const inserted = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [trackerInsert({ recordId: "up-uuid", userId, type: "calories", now })],
    });
    const serverId = inserted.insertIdMap["up-uuid"];

    const updated = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        {
          tableName: "health_trackers",
          recordId: serverId,
          operation: "update" as const,
          payload: { userId, type: "calories", config: { goalDaily: 2200 }, updatedAt: now + 5 },
          clientId: "client-1",
          clientTimestamp: now + 5,
        },
      ],
    });
    expect(updated.rejected).toEqual([]);

    const rows = await allTrackers(t, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].config).toMatchObject({ goalDaily: 2200 });
  });
});
