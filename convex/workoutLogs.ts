import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

export const logSet = mutation({
  args: {
    exerciseId: v.id("exercises"),
    dayKey: v.string(),
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const existing = await ctx.db
      .query("workoutLogs")
      .withIndex("by_exercise_day", (q) =>
        q.eq("exerciseId", args.exerciseId).eq("dayKey", args.dayKey)
      )
      .filter((q) => q.eq(q.field("setNumber"), args.setNumber))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, { reps: args.reps, weight: args.weight });
      return existing._id;
    }
    return await ctx.db.insert("workoutLogs", { userId, ...args });
  },
});

export const getLogsForDay = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("workoutLogs")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey)
      )
      .collect();
  },
});
