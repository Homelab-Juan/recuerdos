import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { requireExerciseOwner, requireRoutineOwner } from "./helpers";
import { bumpWatermark } from "../sync/watermark";

// ─── Routines (templates) ─────────────────────────────────────────────────────
//
// Read cost: O(R) where R = number of routines the user has created.
// Bounded in practice (users rarely create > 20 routines).
// Uses by_user index → no full-table scan.

export const listAll = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100);
  },
});

export const createRoutine = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const userId = await requireAuth(ctx);
    const id = await ctx.db.insert("fitness_routines", {
      userId,
      name,
      updatedAt: Date.now(),
    });
    await bumpWatermark(ctx, userId);
    return id;
  },
});

export const renameRoutine = mutation({
  args: { routineId: v.id("fitness_routines"), name: v.string() },
  handler: async (ctx, { routineId, name }) => {
    const userId = await requireAuth(ctx);
    await requireRoutineOwner(ctx, routineId, userId);
    await ctx.db.patch(routineId, { name, updatedAt: Date.now() });
    await bumpWatermark(ctx, userId);
  },
});

export const deleteRoutine = mutation({
  args: { routineId: v.id("fitness_routines") },
  handler: async (ctx, { routineId }) => {
    const userId = await requireAuth(ctx);
    await requireRoutineOwner(ctx, routineId, userId);

    // Cascade: soft-delete exercises in this routine template to preserve
    // historical workout logs that reference them.
    const exercises = await ctx.db
      .query("fitness_exercises")
      .withIndex("by_routine", (q) => q.eq("routineId", routineId))
      .take(50);
    const now = Date.now();
    for (const ex of exercises) await ctx.db.patch(ex._id, { deletedAt: now, updatedAt: now });

    // Cascade: remove any calendar assignments pointing to this routine.
    const assignments = await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_routine", (q) =>
        q.eq("userId", userId).eq("routineId", routineId),
      )
      .take(50);
    for (const a of assignments) await ctx.db.delete(a._id);

    await ctx.db.delete(routineId);
    await bumpWatermark(ctx, userId);
  },
});

// ─── Exercises ────────────────────────────────────────────────────────────────
//
// Exercises belong directly to a routine template.
// Read cost: O(E) where E = exercises in the routine.
// Uses by_routine index.  Client receives them pre-sorted by order.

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

export const addExercise = mutation({
  args: {
    routineId: v.id("fitness_routines"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
    trackSides: v.optional(v.boolean()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { routineId, name, sets, reps, trackSides, notes }) => {
    const userId = await requireAuth(ctx);
    await requireRoutineOwner(ctx, routineId, userId);

    const existing = await ctx.db
      .query("fitness_exercises")
      .withIndex("by_routine_order", (q) => q.eq("routineId", routineId))
      .take(50);
    const order = existing.length === 0 ? 0 : Math.max(...existing.map((e) => e.order)) + 1;
    const id = await ctx.db.insert("fitness_exercises", {
      routineId,
      name,
      sets,
      reps,
      order,
      ...(trackSides !== undefined ? { trackSides } : {}),
      ...(notes !== undefined ? { notes } : {}),
      updatedAt: Date.now(),
    });
    await bumpWatermark(ctx, userId);
    return id;
  },
});

export const updateExercise = mutation({
  args: {
    exerciseId: v.id("fitness_exercises"),
    name: v.optional(v.string()),
    sets: v.optional(v.number()),
    reps: v.optional(v.number()),
    trackSides: v.optional(v.boolean()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { exerciseId, notes: rawNotes, ...rest }) => {
    const userId = await requireAuth(ctx);
    const { exercise } = await requireExerciseOwner(ctx, exerciseId, userId);

    // Block structural changes that would make existing logs semantically incoherent.
    // Reject-first: if logs exist for this exercise, disallow reducing set count or
    // toggling side-tracking.
    const setsReducing = rest.sets !== undefined && rest.sets < exercise.sets;
    const sidesToggling =
      rest.trackSides !== undefined &&
      Boolean(rest.trackSides) !== Boolean(exercise.trackSides);

    if (setsReducing || sidesToggling) {
      const hasLogs = await ctx.db
        .query("fitness_workout_logs")
        .withIndex("by_exercise_day", (q) => q.eq("exerciseId", exerciseId))
        .first();
      if (hasLogs) {
        throw new Error(
          setsReducing
            ? "No se puede reducir el número de series: ya hay registros guardados."
            : "No se puede cambiar el seguimiento por lado cuando ya hay registros guardados.",
        );
      }
    }

    // An empty notes string signals intent to clear the field (unset it).
    const notesUpdate: { notes?: string } =
      rawNotes !== undefined
        ? { notes: rawNotes === "" ? undefined : rawNotes }
        : {};
    await ctx.db.patch(exerciseId, { ...rest, ...notesUpdate, updatedAt: Date.now() });
    await bumpWatermark(ctx, userId);
  },
});

export const deleteExercise = mutation({
  args: { exerciseId: v.id("fitness_exercises") },
  handler: async (ctx, { exerciseId }) => {
    const userId = await requireAuth(ctx);
    await requireExerciseOwner(ctx, exerciseId, userId);
    // Soft-delete to preserve historical workout logs that reference this exercise.
    await ctx.db.patch(exerciseId, { deletedAt: Date.now(), updatedAt: Date.now() });
    await bumpWatermark(ctx, userId);
  },
});

export const reorderExercises = mutation({
  args: {
    exercises: v.array(v.object({ id: v.id("fitness_exercises"), order: v.number() })),
  },
  handler: async (ctx, { exercises }) => {
    const userId = await requireAuth(ctx);
    // Validate all exercises before patching any — rejects partial reorder on invalid input.
    for (const { id } of exercises) {
      await requireExerciseOwner(ctx, id, userId);
    }
    // All exercises validated — safe to patch.
    for (const { id, order } of exercises) {
      await ctx.db.patch(id, { order, updatedAt: Date.now() });
    }
    await bumpWatermark(ctx, userId);
  },
});
