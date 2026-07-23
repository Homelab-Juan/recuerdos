import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

/**
 * Bump (or create) the watermark for a single user. Call this at the end of
 * every server-side write path that mutates a synced table. It is safe to call
 * multiple times in one transaction — the document is simply overwritten with a
 * larger timestamp.
 */
export async function bumpWatermark(
  ctx: { db: any },
  userId: Id<"users">,
): Promise<void> {
  const existing = await ctx.db
    .query("sync_watermarks")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .first();

  const now = Math.max(Date.now(), (existing?.ts ?? 0) + 1);
  if (existing) {
    await ctx.db.patch(existing._id, { ts: now });
  } else {
    await ctx.db.insert("sync_watermarks", { userId, ts: now });
  }
}

/**
 * Reactive query watched by the client. It only reads `sync_watermarks` and
 * `share_grants`, so it re-fires only when:
 *  - the caller's own watermark changes, or
 *  - a grantee relationship changes (creating/revoking a grant), or
 *  - an owner's watermark changes (someone who shared data with the caller).
 *
 * It never reads the 23+ domain tables, avoiding the cross-table reactive
 * subscription blowup that a naive all-tables watch would cause.
 */
export const watch = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { ts: 0, ownerTs: {} };
    }

    // Collect every user who has granted the caller access to data.
    // We intentionally do not filter by domain so the watermark watch works
    // for finance, health, workout, or any future shared domain.
    const grants = await ctx.db
      .query("share_grants")
      .withIndex("by_grantee_domain", (q: any) => q.eq("granteeId", userId))
      .collect();

    const ownerIds = new Set<Id<"users">>([userId]);
    for (const grant of grants) {
      ownerIds.add(grant.ownerId as Id<"users">);
    }

    const ownerTs: Record<string, number> = {};
    for (const ownerId of ownerIds) {
      const watermark = await ctx.db
        .query("sync_watermarks")
        .withIndex("by_user", (q: any) => q.eq("userId", ownerId))
        .first();
      ownerTs[ownerId] = watermark?.ts ?? 0;
    }

    return { ts: ownerTs[userId] ?? 0, ownerTs };
  },
});
