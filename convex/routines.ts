import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

// ─── Routines ────────────────────────────────────────────────────────────────

export const getOrCreate = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const routine = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    return routine ?? null;
  },
});

export const ensureRoutine = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const existing = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("routines", { userId, name });
  },
});

// ─── Routine Days ─────────────────────────────────────────────────────────────

export const getDays = query({
  args: { routineId: v.id("routines") },
  handler: async (ctx, { routineId }) => {
    const days = await ctx.db
      .query("routineDays")
      .withIndex("by_routine", (q) => q.eq("routineId", routineId))
      .collect();
    return days.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  },
});

export const upsertDay = mutation({
  args: {
    routineId: v.id("routines"),
    dayOfWeek: v.number(),
    label: v.string(),
  },
  handler: async (ctx, { routineId, dayOfWeek, label }) => {
    const existing = await ctx.db
      .query("routineDays")
      .withIndex("by_routine", (q) => q.eq("routineId", routineId))
      .filter((q) => q.eq(q.field("dayOfWeek"), dayOfWeek))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { label });
      return existing._id;
    }
    return await ctx.db.insert("routineDays", { routineId, dayOfWeek, label });
  },
});

// ─── Exercises ────────────────────────────────────────────────────────────────

export const getExercises = query({
  args: { routineDayId: v.id("routineDays") },
  handler: async (ctx, { routineDayId }) => {
    const items = await ctx.db
      .query("exercises")
      .withIndex("by_day", (q) => q.eq("routineDayId", routineDayId))
      .collect();
    return items.sort((a, b) => a.order - b.order);
  },
});

export const addExercise = mutation({
  args: {
    routineDayId: v.id("routineDays"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
  },
  handler: async (ctx, { routineDayId, name, sets, reps }) => {
    const existing = await ctx.db
      .query("exercises")
      .withIndex("by_day", (q) => q.eq("routineDayId", routineDayId))
      .collect();
    const order = existing.length;
    return await ctx.db.insert("exercises", { routineDayId, name, sets, reps, order });
  },
});

export const updateExercise = mutation({
  args: {
    exerciseId: v.id("exercises"),
    name: v.optional(v.string()),
    sets: v.optional(v.number()),
    reps: v.optional(v.number()),
  },
  handler: async (ctx, { exerciseId, ...updates }) => {
    await ctx.db.patch(exerciseId, updates);
  },
});

export const deleteExercise = mutation({
  args: { exerciseId: v.id("exercises") },
  handler: async (ctx, { exerciseId }) => {
    await ctx.db.delete(exerciseId);
  },
});

export const reorderExercises = mutation({
  args: {
    exercises: v.array(v.object({ id: v.id("exercises"), order: v.number() })),
  },
  handler: async (ctx, { exercises }) => {
    for (const { id, order } of exercises) {
      await ctx.db.patch(id, { order });
    }
  },
});

export const moveExerciseToDay = mutation({
  args: {
    exerciseId: v.id("exercises"),
    targetDayId: v.id("routineDays"),
    order: v.number(),
  },
  handler: async (ctx, { exerciseId, targetDayId, order }) => {
    await ctx.db.patch(exerciseId, { routineDayId: targetDayId, order });
  },
});

const DAYS_FULL_ES = [
  "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo",
];

/** Move an exercise to another day (0=Mon…6=Sun), creating the day if needed */
export const moveExerciseToDayByIndex = mutation({
  args: {
    exerciseId: v.id("exercises"),
    routineId: v.id("routines"),
    targetDayOfWeek: v.number(),
  },
  handler: async (ctx, { exerciseId, routineId, targetDayOfWeek }) => {
    let targetDay = await ctx.db
      .query("routineDays")
      .withIndex("by_routine", (q) => q.eq("routineId", routineId))
      .filter((q) => q.eq(q.field("dayOfWeek"), targetDayOfWeek))
      .first();

    if (!targetDay) {
      const id = await ctx.db.insert("routineDays", {
        routineId,
        dayOfWeek: targetDayOfWeek,
        label: DAYS_FULL_ES[targetDayOfWeek],
      });
      targetDay = await ctx.db.get(id);
    }

    const targetExercises = await ctx.db
      .query("exercises")
      .withIndex("by_day", (q) => q.eq("routineDayId", targetDay!._id))
      .collect();

    await ctx.db.patch(exerciseId, {
      routineDayId: targetDay!._id,
      order: targetExercises.length,
    });
  },
});
