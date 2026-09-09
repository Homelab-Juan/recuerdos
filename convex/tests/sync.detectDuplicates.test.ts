/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

const DAY = 86_400_000;

// Detection queries are read-only diagnostics: these tests prove they report
// duplicate groups correctly and that running them mutates nothing.

describe("detectDuplicates.detectFitnessCalendarAssignmentDuplicates", () => {
  it("reports a duplicate (userId, dayKey) group with the max-updatedAt survivor proposed, and reads only", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const routineA = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Routine A", updatedAt: 1 }),
    );
    const routineB = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Routine B", updatedAt: 1 }),
    );

    const inserted = await t.run(async (ctx) => ({
      older: await ctx.db.insert("fitness_calendar_assignments", {
        userId,
        dayKey: "2026-02-01",
        routineId: routineA,
        updatedAt: 1000,
      }),
      newer: await ctx.db.insert("fitness_calendar_assignments", {
        userId,
        dayKey: "2026-02-01",
        routineId: routineB,
        updatedAt: 2000,
      }),
      // A different day — must NOT appear in any duplicate group.
      otherDay: await ctx.db.insert("fitness_calendar_assignments", {
        userId,
        dayKey: "2026-02-02",
        routineId: routineA,
        updatedAt: 3000,
      }),
    }));

    const before = await t.run(async (ctx) => ({
      older: await ctx.db.get(inserted.older),
      newer: await ctx.db.get(inserted.newer),
      otherDay: await ctx.db.get(inserted.otherDay),
    }));

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.sync.detectDuplicates.detectFitnessCalendarAssignmentDuplicates, {});

    expect(result.duplicateGroupCount).toBe(1);
    expect(result.duplicateRowCount).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.groups).toHaveLength(1);

    const group = result.groups[0];
    expect(group.dayKey).toBe("2026-02-01");
    expect(group.survivorRule).toBe("max updatedAt, ties: max _creationTime, then max id");
    expect(group.proposedSurvivorId).toBe(inserted.newer);
    expect(group.rows.map((r) => r.id).sort()).toEqual(
      [inserted.older, inserted.newer].sort(),
    );
    expect(group.rows.map((r) => r.updatedAt).sort()).toEqual([1000, 2000]);

    // Read-only proof: every document is byte-identical after the query ran.
    const after = await t.run(async (ctx) => ({
      older: await ctx.db.get(inserted.older),
      newer: await ctx.db.get(inserted.newer),
      otherDay: await ctx.db.get(inserted.otherDay),
    }));
    expect(after).toEqual(before);
  });

  it("reports zero groups when no duplicates exist", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const routine = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Solo", updatedAt: 1 }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("fitness_calendar_assignments", {
        userId,
        dayKey: "2026-02-01",
        routineId: routine,
        updatedAt: 1000,
      }),
    );

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.sync.detectDuplicates.detectFitnessCalendarAssignmentDuplicates, {});

    expect(result.duplicateGroupCount).toBe(0);
    expect(result.groups).toEqual([]);
  });

  it("does not leak other users' rows into the report", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const routineA = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId: userA, name: "A", updatedAt: 1 }),
    );
    const routineB = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId: userB, name: "B", updatedAt: 1 }),
    );

    await t.run(async (ctx) => {
      // Duplicate group belonging to userB only.
      await ctx.db.insert("fitness_calendar_assignments", {
        userId: userB,
        dayKey: "2026-02-01",
        routineId: routineB,
        updatedAt: 1000,
      });
      await ctx.db.insert("fitness_calendar_assignments", {
        userId: userB,
        dayKey: "2026-02-01",
        routineId: routineB,
        updatedAt: 2000,
      });
      // Single row for userA.
      await ctx.db.insert("fitness_calendar_assignments", {
        userId: userA,
        dayKey: "2026-03-01",
        routineId: routineA,
        updatedAt: 3000,
      });
    });

    const resultA = await t
      .withIdentity({ subject: userA })
      .query(api.sync.detectDuplicates.detectFitnessCalendarAssignmentDuplicates, {});
    const resultB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.detectDuplicates.detectFitnessCalendarAssignmentDuplicates, {});

    expect(resultA.duplicateGroupCount).toBe(0);
    expect(resultB.duplicateGroupCount).toBe(1);
    expect(resultB.duplicateRowCount).toBe(2);
  });
});

describe("detectDuplicates.detectHealthTrackerDuplicates", () => {
  it("reports duplicate (userId, type) groups with per-tracker event/item counts and the earliest-created survivor proposed, and reads only", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();
    const base = now - 10 * DAY;

    const inserted = await t.run(async (ctx) => {
      // Duplicate (userId, weight) group. t1 is earliest (smallest _creationTime).
      const t1 = await ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight",
        enabled: true,
        sortOrder: 0,
        config: { unit: "kg" },
      });
      const t2 = await ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight (2)",
        enabled: true,
        sortOrder: 1,
        config: { unit: "kg" },
      });
      // Non-duplicate type — must not appear.
      const steps = await ctx.db.insert("health_trackers", {
        userId,
        type: "steps",
        name: "Steps",
        enabled: true,
        sortOrder: 2,
        config: {},
      });

      // Events split across both weight trackers; items on each.
      await ctx.db.insert("health_events", {
        userId,
        trackerId: t1,
        trackerType: "weight",
        occurredAt: base,
        dayKey: "2026-01-02",
        data: { entryType: "weight", weight: 80 },
        createdAt: base,
        updatedAt: base,
      });
      await ctx.db.insert("health_events", {
        userId,
        trackerId: t1,
        trackerType: "weight",
        occurredAt: base + 1,
        dayKey: "2026-01-03",
        data: { entryType: "weight", weight: 79.5 },
        createdAt: base + 1,
        updatedAt: base + 1,
      });
      await ctx.db.insert("health_events", {
        userId,
        trackerId: t2,
        trackerType: "weight",
        occurredAt: base + 2,
        dayKey: "2026-01-04",
        data: { entryType: "weight", weight: 79.2 },
        createdAt: base + 2,
        updatedAt: base + 2,
      });
      await ctx.db.insert("health_tracker_items", {
        userId,
        trackerId: t1,
        trackerType: "measurement",
        name: "Neck",
        status: "active",
        attributes: {},
        createdAt: base,
        updatedAt: base,
      });
      await ctx.db.insert("health_tracker_items", {
        userId,
        trackerId: t2,
        trackerType: "measurement",
        name: "Waist",
        status: "active",
        attributes: {},
        createdAt: base,
        updatedAt: base,
      });

      return { t1, t2, steps };
    });

    const before = await t.run(async (ctx) => ({
      t1: await ctx.db.get(inserted.t1),
      t2: await ctx.db.get(inserted.t2),
      steps: await ctx.db.get(inserted.steps),
    }));

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.sync.detectDuplicates.detectHealthTrackerDuplicates, {});

    expect(result.duplicateGroupCount).toBe(1);
    expect(result.duplicateRowCount).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.groups).toHaveLength(1);

    const group = result.groups[0];
    expect(group.type).toBe("weight");
    expect(group.survivorRule).toContain("min createdAt");
    // t1 was inserted first → smallest _creationTime → proposed survivor.
    expect(group.proposedSurvivorId).toBe(inserted.t1);

    const t1Row = group.rows.find((r) => r.id === inserted.t1);
    const t2Row = group.rows.find((r) => r.id === inserted.t2);
    expect(t1Row).toBeDefined();
    expect(t2Row).toBeDefined();
    expect(t1Row!.eventsCount).toBe(2);
    expect(t1Row!.trackerItemsCount).toBe(1);
    expect(t2Row!.eventsCount).toBe(1);
    expect(t2Row!.trackerItemsCount).toBe(1);
    expect(t1Row!.proposedCreatedAt).toBeLessThanOrEqual(t2Row!.proposedCreatedAt);

    // Read-only proof.
    const after = await t.run(async (ctx) => ({
      t1: await ctx.db.get(inserted.t1),
      t2: await ctx.db.get(inserted.t2),
      steps: await ctx.db.get(inserted.steps),
    }));
    expect(after).toEqual(before);
  });

  it("reports zero groups when one tracker per type exists", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    await t.run(async (ctx) => {
      await ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight",
        enabled: true,
        sortOrder: 0,
        config: {},
      });
      await ctx.db.insert("health_trackers", {
        userId,
        type: "steps",
        name: "Steps",
        enabled: true,
        sortOrder: 1,
        config: {},
      });
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.sync.detectDuplicates.detectHealthTrackerDuplicates, {});

    expect(result.duplicateGroupCount).toBe(0);
    expect(result.groups).toEqual([]);
  });

  it("requires authentication", async () => {
    const t = convexTest({ schema, modules });
    await expect(
      t.query(api.sync.detectDuplicates.detectHealthTrackerDuplicates, {}),
    ).rejects.toThrow(/Not authenticated/i);
    await expect(
      t.query(api.sync.detectDuplicates.detectFitnessCalendarAssignmentDuplicates, {}),
    ).rejects.toThrow(/Not authenticated/i);
  });
});
