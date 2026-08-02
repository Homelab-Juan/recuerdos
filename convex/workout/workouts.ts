import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";

export const getWorkoutsForUser = query({
  args: {
    dayKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;

    const dayKey = args.dayKey;
    let workouts;
    if (dayKey) {
      workouts = await ctx.db
        .query("fitness_workouts")
        .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("dayKey", dayKey))
        .filter((q) => !q.eq(q.field("deletedAt"), undefined) === false)
        .order("desc")
        .take(args.limit ?? 50);
    } else {
      workouts = await ctx.db
        .query("fitness_workouts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .filter((q) => !q.eq(q.field("deletedAt"), undefined) === false)
        .order("desc")
        .take(args.limit ?? 50);
    }

    return workouts.map((w) => ({
      id: w._id,
      externalId: w.externalId,
      name: w.name,
      dayKey: w.dayKey,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSeconds: w.durationSeconds,
      activeEnergyKJ: w.healthKitData.activeEnergyBurnedKJ,
      avgHeartRate: w.healthKitData.avgHeartRate,
      maxHeartRate: w.healthKitData.maxHeartRate,
      minHeartRate: w.healthKitData.minHeartRate,
      userMetaUrl: w.userMeta.url,
      userMetaLugar: w.userMeta.lugar,
    }));
  },
});
