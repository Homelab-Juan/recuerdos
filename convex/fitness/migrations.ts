import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";

const MAX_BATCH = 500;

export const migrateRoutines = mutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }) => {
    const userId = await requireAuth(ctx);

    const existing = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1);

    if (existing.length > 0) {
      return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
    }

    const oldItems = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    if (dryRun) return { scanned: oldItems.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const item of oldItems) {
      await ctx.db.insert("fitness_routines", { userId: item.userId, name: item.name });
      migrated += 1;
    }

    return { scanned: oldItems.length, migrated };
  },
});

export const migrateExercises = mutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }) => {
    const userId = await requireAuth(ctx);

    const oldRoutines = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const newRoutines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    let scanned = 0;
    let migrated = 0;

    for (const oldRoutine of oldRoutines) {
      const newRoutine = newRoutines.find(
        (r) => r.name === oldRoutine.name && r.userId === oldRoutine.userId,
      );
      if (!newRoutine) continue;

      const oldExercises = await ctx.db
        .query("exercises")
        .withIndex("by_routine", (q) => q.eq("routineId", oldRoutine._id))
        .take(MAX_BATCH);

      scanned += oldExercises.length;

      if (dryRun) continue;

      for (const ex of oldExercises) {
        if (ex.deletedAt) continue;
        await ctx.db.insert("fitness_exercises", {
          routineId: newRoutine._id,
          name: ex.name,
          sets: ex.sets,
          reps: ex.reps,
          order: ex.order,
          ...(ex.trackSides !== undefined ? { trackSides: ex.trackSides } : {}),
          ...(ex.notes !== undefined ? { notes: ex.notes } : {}),
        });
        migrated += 1;
      }
    }

    return { scanned, migrated, dryRun: Boolean(dryRun) };
  },
});

export const migrateCalendarAssignments = mutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }) => {
    const userId = await requireAuth(ctx);

    if (!dryRun) {
      const existing = await ctx.db
        .query("fitness_calendar_assignments")
        .withIndex("by_user_day", (q) => q.eq("userId", userId))
        .take(1);
      if (existing.length > 0) {
        return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
      }
    }

    const oldRoutines = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const newRoutines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const oldAssignments = await ctx.db
      .query("calendarAssignments")
      .withIndex("by_user_day", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    if (dryRun) return { scanned: oldAssignments.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const assignment of oldAssignments) {
      const oldRoutine = oldRoutines.find((r) => r._id === assignment.routineId);
      if (!oldRoutine) continue;
      const newRoutine = newRoutines.find(
        (r) => r.name === oldRoutine.name && r.userId === oldRoutine.userId,
      );
      if (!newRoutine) continue;

      await ctx.db.insert("fitness_calendar_assignments", {
        userId: assignment.userId,
        dayKey: assignment.dayKey,
        routineId: newRoutine._id,
      });
      migrated += 1;
    }

    return { scanned: oldAssignments.length, migrated };
  },
});

export const migrateWorkoutLogs = mutation({
  args: { dryRun: v.optional(v.boolean()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { dryRun, batchSize }) => {
    const userId = await requireAuth(ctx);
    const safeBatch = Math.max(50, Math.min(batchSize ?? 300, MAX_BATCH));

    if (!dryRun) {
      const existing = await ctx.db
        .query("fitness_workout_logs")
        .withIndex("by_user_day", (q) => q.eq("userId", userId))
        .take(1);
      if (existing.length > 0) {
        return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
      }
    }

    const oldRoutines = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const newRoutines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const oldExToNewEx = new Map<string, Id<"fitness_exercises">>();

    for (const oldRoutine of oldRoutines) {
      const newRoutine = newRoutines.find(
        (r) => r.name === oldRoutine.name && r.userId === oldRoutine.userId,
      );
      if (!newRoutine) continue;

      const oldExercises = await ctx.db
        .query("exercises")
        .withIndex("by_routine", (q) => q.eq("routineId", oldRoutine._id))
        .take(MAX_BATCH);

      const newExercises = await ctx.db
        .query("fitness_exercises")
        .withIndex("by_routine", (q) => q.eq("routineId", newRoutine._id))
        .take(MAX_BATCH);

      for (const oldEx of oldExercises) {
        const newEx = newExercises.find((e) => e.name === oldEx.name);
        if (newEx) {
          oldExToNewEx.set(oldEx._id, newEx._id);
        }
      }
    }

    const oldLogs = await ctx.db
      .query("workoutLogs")
      .withIndex("by_user_day", (q) => q.eq("userId", userId))
      .take(safeBatch);

    if (dryRun) return { scanned: oldLogs.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const log of oldLogs) {
      const newExId: Id<"fitness_exercises"> | undefined = oldExToNewEx.get(log.exerciseId);
      if (!newExId) continue;

      await ctx.db.insert("fitness_workout_logs", {
        userId: log.userId,
        exerciseId: newExId,
        dayKey: log.dayKey,
        setNumber: log.setNumber,
        reps: log.reps,
        weight: log.weight,
        ...(log.side !== undefined ? { side: log.side } : {}),
      });
      migrated += 1;
    }

    return { scanned: oldLogs.length, migrated };
  },
});

export const migrateExerciseNotes = mutation({
  args: { dryRun: v.optional(v.boolean()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { dryRun, batchSize }) => {
    const userId = await requireAuth(ctx);
    const safeBatch = Math.max(50, Math.min(batchSize ?? 300, MAX_BATCH));

    if (!dryRun) {
      const existing = await ctx.db
        .query("fitness_exercise_notes")
        .withIndex("by_user_day", (q) => q.eq("userId", userId))
        .take(1);
      if (existing.length > 0) {
        return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
      }
    }

    const oldRoutines = await ctx.db
      .query("routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const newRoutines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const oldExToNewEx = new Map<string, Id<"fitness_exercises">>();

    for (const oldRoutine of oldRoutines) {
      const newRoutine = newRoutines.find(
        (r) => r.name === oldRoutine.name && r.userId === oldRoutine.userId,
      );
      if (!newRoutine) continue;

      const oldExercises = await ctx.db
        .query("exercises")
        .withIndex("by_routine", (q) => q.eq("routineId", oldRoutine._id))
        .take(MAX_BATCH);

      const newExercises = await ctx.db
        .query("fitness_exercises")
        .withIndex("by_routine", (q) => q.eq("routineId", newRoutine._id))
        .take(MAX_BATCH);

      for (const oldEx of oldExercises) {
        const newEx = newExercises.find((e) => e.name === oldEx.name);
        if (newEx) {
          oldExToNewEx.set(oldEx._id, newEx._id);
        }
      }
    }

    const oldNotes = await ctx.db
      .query("exerciseNotes")
      .withIndex("by_user_day", (q) => q.eq("userId", userId))
      .take(safeBatch);

    if (dryRun) return { scanned: oldNotes.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const note of oldNotes) {
      const newExId: Id<"fitness_exercises"> | undefined = oldExToNewEx.get(note.exerciseId);
      if (!newExId) continue;

      await ctx.db.insert("fitness_exercise_notes", {
        userId: note.userId,
        exerciseId: newExId,
        dayKey: note.dayKey,
        notes: note.notes,
      });
      migrated += 1;
    }

    return { scanned: oldNotes.length, migrated };
  },
});

export const migrateWorkouts = mutation({
  args: { dryRun: v.optional(v.boolean()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { dryRun, batchSize }) => {
    const userId = await requireAuth(ctx);
    const safeBatch = Math.max(50, Math.min(batchSize ?? 300, MAX_BATCH));

    if (!dryRun) {
      const existing = await ctx.db
        .query("fitness_workouts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(1);
      if (existing.length > 0) {
        return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
      }
    }

    const oldWorkouts = await ctx.db
      .query("workouts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(safeBatch);

    if (dryRun) return { scanned: oldWorkouts.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const w of oldWorkouts) {
      await ctx.db.insert("fitness_workouts", {
        userId: w.userId,
        externalId: w.externalId,
        dayKey: w.dayKey,
        startedAt: w.startedAt,
        endedAt: w.endedAt,
        durationSeconds: w.durationSeconds,
        name: w.name,
        healthKitData: w.healthKitData,
        userMeta: w.userMeta,
        source: w.source,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
        ...(w.deletedAt !== undefined ? { deletedAt: w.deletedAt } : {}),
      });
      migrated += 1;
    }

    return { scanned: oldWorkouts.length, migrated };
  },
});
