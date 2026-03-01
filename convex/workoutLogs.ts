import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

// ─── Workout log mutations ────────────────────────────────────────────────────

/**
 * Log (or update) a single set.
 *
 * Upsert strategy:
 *   1. Read via by_exercise_day (exerciseId + dayKey) + filter on setNumber.
 *      This is an O(sets-per-exercise) scan of an already-narrow index slice —
 *      worst case ~20 documents, not unbounded.
 *   2. Patch if exists, insert if not.
 *
 * Alternative: a 3-field compound index [exerciseId, dayKey, setNumber] gives
 * O(1) upsert, at the cost of a third index on every write.  Switch to that
 * if sets-per-exercise routinely exceeds ~50.
 */
export const logSet = mutation({
  args: {
    exerciseId: v.id("exercises"),
    dayKey: v.string(),
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
    // Present only when the exercise has trackSides=true.
    side: v.optional(v.union(v.literal("left"), v.literal("right"))),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const existing = await ctx.db
      .query("workoutLogs")
      .withIndex("by_exercise_day", (q) =>
        q.eq("exerciseId", args.exerciseId).eq("dayKey", args.dayKey),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("setNumber"), args.setNumber),
          q.eq(q.field("side"), args.side),
        ),
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, { reps: args.reps, weight: args.weight });
      return existing._id;
    }
    return await ctx.db.insert("workoutLogs", { userId, ...args });
  },
});

// ─── Workout log queries ──────────────────────────────────────────────────────

/**
 * Get ALL logs for a user on a given day.
 *
 * Cost: 1 index read via by_user_day.  Result set is bounded by
 * (exercises × sets) for that day — practically ≤ 200 documents.
 *
 * The caller distributes results client-side to each ExerciseCard.
 * This avoids an N+1 pattern where each card fires its own subscription.
 */
export const getLogsForDay = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("workoutLogs")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .collect();
  },
});

/**
 * Aggregate total volume (reps × weight) per day for a date range.
 * Used for progress charts and analytics.
 *
 * Cost: 1 range scan on by_user_day.  For a 90-day window with 10 exercises
 * and 4 sets this is ≤ 3 600 docs — acceptable.  For longer windows, paginate.
 */
export const getVolumeForRange = query({
  args: { startKey: v.string(), endKey: v.string() },
  handler: async (ctx, { startKey, endKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const logs = await ctx.db
      .query("workoutLogs")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).gte("dayKey", startKey).lte("dayKey", endKey),
      )
      .collect();

    const byDay = new Map<string, number>();
    for (const log of logs) {
      byDay.set(log.dayKey, (byDay.get(log.dayKey) ?? 0) + log.reps * log.weight);
    }
    return Array.from(byDay.entries())
      .map(([dayKey, volume]) => ({ dayKey, volume }))
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  },
});
