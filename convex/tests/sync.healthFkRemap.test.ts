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

describe("applyChanges foreign-key remapping for health (Finding #4, Group B)", () => {
  it("remaps trackerId/parentEventId on events and trackerId/parentId on tracker items in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const trackerUuid = uuid();
    const parentEventUuid = uuid();
    const childEventUuid = uuid();
    const itemUuid = uuid();
    const subItemUuid = uuid();

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        {
          tableName: "health_trackers",
          recordId: trackerUuid,
          operation: "insert",
          payload: { userId, type: "medication", name: "Injection tracker", enabled: true, sortOrder: 0, config: {}, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "health_events",
          recordId: parentEventUuid,
          operation: "insert",
          payload: {
            userId,
            trackerId: trackerUuid,
            trackerType: "medication",
            occurredAt: now,
            dayKey: "2026-07-01",
            data: { entryType: "health", subType: "injection", payload: { medication: "T", doseMg: 10, site: "abdomen", cycleLength: 7 } },
            createdAt: now,
            updatedAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "health_events",
          recordId: childEventUuid,
          operation: "insert",
          payload: {
            userId,
            trackerId: trackerUuid,
            trackerType: "medication",
            occurredAt: now,
            dayKey: "2026-07-03",
            parentEventId: parentEventUuid,
            cycleDay: 3,
            cycleLength: 7,
            data: { entryType: "health", subType: "injection_day_effects", payload: { sideEffects: [{ effect: "tired" }], notes: "" } },
            createdAt: now,
            updatedAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "health_tracker_items",
          recordId: itemUuid,
          operation: "insert",
          payload: { userId, trackerId: trackerUuid, trackerType: "medication", name: "T", status: "active", attributes: {}, createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "health_tracker_items",
          recordId: subItemUuid,
          operation: "insert",
          payload: { userId, trackerId: trackerUuid, trackerType: "measurement", parentId: itemUuid, name: "sub", status: "active", attributes: {}, createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(5);

    const realTrackerId = result.insertIdMap[trackerUuid];
    const realParentEventId = result.insertIdMap[parentEventUuid];
    const realItemId = result.insertIdMap[itemUuid];
    expect(realTrackerId).not.toBe(trackerUuid);
    expect(realParentEventId).not.toBe(parentEventUuid);
    expect(realItemId).not.toBe(itemUuid);

    const parentEvent = await t.run(async (ctx) => ctx.db.get("health_events", result.insertIdMap[parentEventUuid] as Id<"health_events">));
    expect(parentEvent?.trackerId).toBe(realTrackerId);

    const childEvent = await t.run(async (ctx) => ctx.db.get("health_events", result.insertIdMap[childEventUuid] as Id<"health_events">));
    expect(childEvent?.trackerId).toBe(realTrackerId);
    expect(childEvent?.parentEventId).toBe(realParentEventId);

    const item = await t.run(async (ctx) => ctx.db.get("health_tracker_items", result.insertIdMap[itemUuid] as Id<"health_tracker_items">));
    expect(item?.trackerId).toBe(realTrackerId);

    const subItem = await t.run(async (ctx) => ctx.db.get("health_tracker_items", result.insertIdMap[subItemUuid] as Id<"health_tracker_items">));
    expect(subItem?.trackerId).toBe(realTrackerId);
    expect(subItem?.parentId).toBe(realItemId);
  });

  it("rejects a health event whose trackerId is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const eventUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "health_events",
        recordId: eventUuid,
        operation: "insert",
        payload: {
          userId,
          trackerId: "not-a-real-convex-id",
          trackerType: "weight",
          occurredAt: now,
          dayKey: "2026-07-03",
          data: { entryType: "weight", weight: 70 },
          createdAt: now,
          updatedAt: now,
        },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([eventUuid]);
  });
});
