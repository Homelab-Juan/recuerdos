/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { ensureTracker } from "../shared/trackerUtils";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

describe("ensureTracker preserves locally-configured tracker config (health Q10)", () => {
  it("merges ingestion weight config instead of wiping goalWeight/desiredLossRate", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
    const now = Date.now();

    await t.run(async (ctx) =>
      ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight",
        enabled: true,
        sortOrder: 0,
        config: { unit: "kg", goalWeight: 70, desiredLossRate: 0.5 },
        updatedAt: now,
      }),
    );

    // Ingestion calls ensureTracker with a fixed { unit } config on every push.
    await t.run(async (ctx) =>
      ensureTracker(ctx as any, userId, "weight", "Weight", true, { unit: "kg" }),
    );

    const tracker = await t.run(async (ctx) =>
      ctx.db
        .query("health_trackers")
        .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "weight"))
        .first(),
    );

    expect(tracker?.config).toMatchObject({
      unit: "kg",
      goalWeight: 70,
      desiredLossRate: 0.5,
    });
  });

  it("merges ingestion calories config instead of wiping goalDaily/goalDailyCalories", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
    const now = Date.now();

    await t.run(async (ctx) =>
      ctx.db.insert("health_trackers", {
        userId,
        type: "calories",
        name: "Calories",
        enabled: true,
        sortOrder: 2,
        config: { unit: "cal", goalDaily: 2200, goalDailyCalories: 2200 },
        updatedAt: now,
      }),
    );

    await t.run(async (ctx) =>
      ensureTracker(ctx as any, userId, "calories", "Calories", true, { unit: "cal" }),
    );

    const tracker = await t.run(async (ctx) =>
      ctx.db
        .query("health_trackers")
        .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "calories"))
        .first(),
    );

    expect(tracker?.config).toMatchObject({
      unit: "cal",
      goalDaily: 2200,
      goalDailyCalories: 2200,
    });
  });

  it("lets incoming config keys win while preserving unrelated existing keys", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;
    const now = Date.now();

    await t.run(async (ctx) =>
      ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight",
        enabled: true,
        sortOrder: 0,
        config: { unit: "kg", goalWeight: 70 },
        updatedAt: now,
      }),
    );

    await t.run(async (ctx) =>
      ensureTracker(ctx as any, userId, "weight", "Weight", true, {
        unit: "lb",
      }),
    );

    const tracker = await t.run(async (ctx) =>
      ctx.db
        .query("health_trackers")
        .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "weight"))
        .first(),
    );

    expect(tracker?.config).toMatchObject({ unit: "lb", goalWeight: 70 });
  });
});
