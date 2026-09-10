/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { ensureTracker, ensureTrackerByType } from "../shared/trackerUtils";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function trackersOfType(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  type: "weight" | "steps" | "calories" | "medication" | "measurement",
) {
  const all = await t.run(async (ctx) => (ctx as any).db.query("health_trackers").collect());
  return (all as { userId: unknown; type: unknown }[]).filter(
    (d) => d.userId === userId && d.type === type,
  );
}

describe("ingestion path cannot fork a second same-type tracker (Proposal 2)", () => {
  it("ensureTracker converges repeated calls to one row", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    // Convex serializes mutations, so back-to-back ingestion pushes must
    // observe each other's rows through the lookup-before-create.
    const first = await t.run(async (ctx) =>
      ensureTracker(ctx as any, userId, "weight", "Weight", true, { unit: "kg" }),
    );
    const second = await t.run(async (ctx) =>
      ensureTracker(ctx as any, userId, "weight", "Weight", true, { unit: "kg" }),
    );

    expect(second).toBe(first);
    expect(await trackersOfType(t, userId, "weight")).toHaveLength(1);
  });

  it("ensureTrackerByType converges repeated calls to one row", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    const first = await t.run(async (ctx) =>
      ensureTrackerByType(ctx as any, userId, "steps", "Steps", { unit: "steps" }),
    );
    const second = await t.run(async (ctx) =>
      ensureTrackerByType(ctx as any, userId, "steps", "Steps", { unit: "steps" }),
    );

    expect(second._id).toBe(first._id);
    const rows = await trackersOfType(t, userId, "steps");
    expect(rows).toHaveLength(1);
  });

  it("different types still create separate trackers", async () => {
    const t = convexTest({ schema, modules });
    const userId = (await t.run(async (ctx) => ctx.db.insert("users", {}))) as Id<"users">;

    await t.run(async (ctx) => ensureTracker(ctx as any, userId, "weight", "Weight", true, { unit: "kg" }));
    await t.run(async (ctx) => ensureTracker(ctx as any, userId, "calories", "Calories", true, { unit: "cal" }));

    expect(await trackersOfType(t, userId, "weight")).toHaveLength(1);
    expect(await trackersOfType(t, userId, "calories")).toHaveLength(1);
  });
});
