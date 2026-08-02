import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";

// ─── Workout log queries ──────────────────────────────────────────────────────

// ─── Session batch query ──────────────────────────────────────────────────────

/**
 * Combined session read: logs + notes for a day in ONE subscription.
 *
 * Replaces two separate subscriptions (getLogsForDay + getNotesForDay) with
 * a single reactive read so a set-level log update only invalidates this one
 * subscription instead of two.
 *
 * Cost: 2 index reads (both O(day-size)).
 */
export const getSessionData = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { logs: [], notes: [] };
    const [logs, notes] = await Promise.all([
      ctx.db
        .query("fitness_workout_logs")
        .withIndex("by_user_day", (q) =>
          q.eq("userId", userId).eq("dayKey", dayKey),
        )
        .take(200),
      ctx.db
        .query("fitness_exercise_notes")
        .withIndex("by_user_day", (q) =>
          q.eq("userId", userId).eq("dayKey", dayKey),
        )
        .take(200),
    ]);
    return { logs, notes };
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
      .query("fitness_workout_logs")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).gte("dayKey", startKey).lte("dayKey", endKey),
      )
      .take(2000);

    const byDay = new Map<string, number>();
    for (const log of logs) {
      byDay.set(log.dayKey, (byDay.get(log.dayKey) ?? 0) + log.reps * log.weight);
    }
    return Array.from(byDay.entries())
      .map(([dayKey, volume]) => ({ dayKey, volume }))
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  },
});

/**
 * For each exercise, find the most recent note that was written before
 * `beforeDayKey`.  Used to surface "last time" hints in the UI.
 *
 * Cost: N reads (one per exercise) × 1 index scan each, all in parallel.
 * N is bounded by entries in the routine (typically < 20).
 */
export const getPreviousNotesForExercises = query({
  args: {
    exerciseIds: v.array(v.id("fitness_exercises")),
    beforeDayKey: v.string(),
  },
  handler: async (ctx, { exerciseIds, beforeDayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const results = await Promise.all(
      exerciseIds.map((exerciseId) =>
        ctx.db
          .query("fitness_exercise_notes")
          .withIndex("by_exercise_day", (q) =>
            q.eq("userId", userId).eq("exerciseId", exerciseId).lt("dayKey", beforeDayKey),
          )
          .order("desc")
          .first(),
      ),
    );

    return results.filter((r): r is NonNullable<typeof r> => r !== null);
  },
});

/**
 * For each exercise, return all workout log entries from the most recent
 * session that occurred before `beforeDayKey`.
 *
 * Cost: 2 × N index reads (one to find the latest dayKey, one to fetch all
 * sets from that day), all in parallel.  N is bounded by routine size (≤ ~20).
 *
 * Used to show "last time" values alongside today's set inputs.
 */
export const getPreviousLogsForExercises = query({
  args: {
    exerciseIds: v.array(v.id("fitness_exercises")),
    beforeDayKey: v.string(),
  },
  handler: async (ctx, { exerciseIds, beforeDayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const results = await Promise.all(
      exerciseIds.map(async (exerciseId) => {
        // Find the latest log for this exercise strictly before today.
        const mostRecent = await ctx.db
          .query("fitness_workout_logs")
          .withIndex("by_exercise_day", (q) =>
            q.eq("exerciseId", exerciseId).lt("dayKey", beforeDayKey),
          )
          .order("desc")
          .first();

        if (!mostRecent || mostRecent.userId !== userId) return [];

        // Fetch every set logged on that day for this exercise.
        const prevDayLogs = await ctx.db
          .query("fitness_workout_logs")
          .withIndex("by_exercise_day", (q) =>
            q.eq("exerciseId", exerciseId).eq("dayKey", mostRecent.dayKey),
          )
          .take(50);

        return prevDayLogs.filter((l) => l.userId === userId);
      }),
    );

    return results.flat();
  },
});
