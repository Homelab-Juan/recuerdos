import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";

// ─── Calendar assignment queries ──────────────────────────────────────────────
//
// These are the performance-critical paths.  Every workout session starts
// with "what routine am I doing today?" — that must be a single indexed
// O(1) read, not a scan.

/**
 * Get today's assignment + the routine name in one query to avoid a
 * client-side waterfall (assignment → routineId → routine.name).
 * Cost: 1 index read for the assignment + 1 document read for the routine
 * (ctx.db.get is an O(1) primary key read).
 */
export const getTodayContext = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const assignment = await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .unique();
    if (!assignment) return null;
    const routine = await ctx.db.get(assignment.routineId);
    if (!routine) return null;
    return { assignment, routine };
  },
});
