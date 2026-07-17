import { ConvexError, v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";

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

export const getWorkoutDetail = query({
  args: {
    workoutId: v.id("fitness_workouts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId || workout.deletedAt) {
      return null;
    }

    return {
      id: workout._id,
      externalId: workout.externalId,
      name: workout.name,
      dayKey: workout.dayKey,
      startedAt: workout.startedAt,
      endedAt: workout.endedAt,
      durationSeconds: workout.durationSeconds,
      activeEnergyKJ: workout.healthKitData.activeEnergyBurnedKJ,
      avgHeartRate: workout.healthKitData.avgHeartRate,
      maxHeartRate: workout.healthKitData.maxHeartRate,
      minHeartRate: workout.healthKitData.minHeartRate,
      intensity: workout.healthKitData.intensity,
      temperature: workout.healthKitData.temperature,
      humidity: workout.healthKitData.humidity,
      userMetaUrl: workout.userMeta.url,
      userMetaLugar: workout.userMeta.lugar,
    };
  },
});

export const updateWorkoutUserMetadata = mutation({
  args: {
    workoutId: v.id("fitness_workouts"),
    url: v.optional(v.string()),
    lugar: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) throw new ConvexError({ code: "no_access" });

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId || workout.deletedAt) {
      throw new ConvexError({ code: "not_found" });
    }

    await ctx.db.patch(args.workoutId, {
      userMeta: {
        url: args.url,
        lugar: args.lugar,
      },
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, userId);
    return { ok: true };
  },
});

export const deleteWorkout = mutation({
  args: {
    workoutId: v.id("fitness_workouts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) throw new ConvexError({ code: "no_access" });

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId) {
      throw new ConvexError({ code: "not_found" });
    }

    // Soft delete
    await ctx.db.patch(args.workoutId, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, userId);
    return { ok: true };
  },
});
