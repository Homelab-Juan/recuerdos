import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Get a tracker by type for a user.
 * Returns null if not found.
 */
export async function getTrackerByType(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  const tracker = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();
  return tracker;
}

/**
 * Ensure a tracker exists for a user with the given type.
 * Creates it if missing, updates enabled/archivedAt if exists but disabled.
 * Returns the tracker ID.
 */
export async function ensureTracker(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: string,
  name: string,
  enabled: boolean,
  config: Record<string, unknown>,
): Promise<Id<"userTrackers">> {
  const existing = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();

  if (existing) {
    await ctx.db.patch(existing._id, {
      name,
      enabled,
      config,
      archivedAt: undefined,
    });
    return existing._id;
  }

  const current = await ctx.db
    .query("userTrackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(100);

  return await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled,
    sortOrder: current.length,
    config,
  });
}

/**
 * Ensure a tracker exists by type for a user.
 * Creates it if missing. Returns the full tracker document.
 */
export async function ensureTrackerByType(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: string,
  name: string,
  initialConfig?: Record<string, unknown>,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing as Doc<"userTrackers">;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: initialConfig ?? {},
    lastEventAt: undefined,
    archivedAt: undefined,
  });

  const tracker = await ctx.db.get(trackerId);
  if (!tracker) {
    throw new Error(`Failed to create tracker: ${name}`);
  }

  await ctx.db.patch(trackerId, {
    config: { ...tracker.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error(`Failed to initialize tracker: ${name}`);
  return patched;
}
