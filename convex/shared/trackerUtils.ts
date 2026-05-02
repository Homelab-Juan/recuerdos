import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Get a tracker by type for a user.
 * Returns null if not found.
 */
export async function getTrackerByType(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  type: string,
): Promise<Id<"userTrackers"> | null> {
  const tracker = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();
  return tracker?._id ?? null;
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
