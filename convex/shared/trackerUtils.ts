import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type HealthTrackerType = Doc<"health_trackers">["type"];

export async function getTrackerByType(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  type: HealthTrackerType,
): Promise<Doc<"health_trackers"> | null> {
  const tracker = await ctx.db
    .query("health_trackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();
  return tracker;
}

export async function ensureTracker(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: HealthTrackerType,
  name: string,
  enabled: boolean,
  config: Record<string, unknown>,
): Promise<Id<"health_trackers">> {
  const existing = await ctx.db
    .query("health_trackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();

  if (existing) {
    // Merge: ingestion passes fixed partial configs (e.g. { unit }), so
    // preserve locally-configured keys (goalWeight, goalDaily, ...) that
    // the incoming payload lacks. Incoming keys win on conflict.
    const existingConfig = (existing.config as Record<string, unknown> | null) ?? {};
    await ctx.db.patch(existing._id, {
      name,
      enabled,
      config: { ...existingConfig, ...config },
      archivedAt: undefined,
      updatedAt: Date.now(),
    });
    return existing._id;
  }

  const current = await ctx.db
    .query("health_trackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(100);

  return await ctx.db.insert("health_trackers", {
    userId,
    type,
    name,
    enabled,
    sortOrder: current.length,
    config,
    updatedAt: Date.now(),
  });
}

export async function ensureTrackerByType(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: HealthTrackerType,
  name: string,
  initialConfig?: Record<string, unknown>,
): Promise<Doc<"health_trackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("health_trackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: initialConfig ?? {},
    lastEventAt: undefined,
    archivedAt: undefined,
    updatedAt: now,
  });

  const tracker = await ctx.db.get(trackerId);
  if (!tracker) {
    throw new Error(`Failed to create tracker: ${name}`);
  }

  await ctx.db.patch(trackerId, {
    config: { ...tracker.config, initializedAt: now },
    updatedAt: now,
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error(`Failed to initialize tracker: ${name}`);
  return patched;
}
