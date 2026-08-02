import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";

// ─── Routines (templates) ─────────────────────────────────────────────────────
//
// Read cost: O(R) where R = number of routines the user has created.
// Bounded in practice (users rarely create > 20 routines).
// Uses by_user index → no full-table scan.

export const getExercises = query({
  args: { routineId: v.id("fitness_routines") },
  handler: async (ctx, { routineId }) => {
    // Ownership check: verify the caller owns the parent routine.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const routine = await ctx.db.get(routineId);
    if (!routine || routine.userId !== userId) return [];

    const items = await ctx.db
      .query("fitness_exercises")
      .withIndex("by_routine_order", (q) => q.eq("routineId", routineId))
      .take(100);
    // Exclude soft-deleted exercises from the active template view.
    // Results come pre-sorted by order from the index — no client sort needed.
    return items.filter((e) => !e.deletedAt);
  },
});
