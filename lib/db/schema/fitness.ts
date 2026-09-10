import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const fitnessRoutines = sqliteTable("fitness_routines", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  exercises: text("exercises", { mode: "json" }),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});

export const fitnessExercises = sqliteTable("fitness_exercises", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  routineId: text("routine_id"),
  name: text("name").notNull(),
  sets: integer("sets").notNull(),
  reps: integer("reps").notNull(),
  order: integer("order").notNull(),
  trackSides: integer("track_sides", { mode: "boolean" }),
  notes: text("notes"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});

export const fitnessCalendarAssignments = sqliteTable("fitness_calendar_assignments", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  dayKey: text("day_key").notNull(),
  routineId: text("routine_id").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
}, (table) => [
  // One assigned routine per (user, day): enforced locally with a unique
  // index and via lookup-before-insert in `applyChanges` server-side
  // (Convex has no declarative uniqueness). `assignRoutine` is an atomic
  // upsert on this target.
  uniqueIndex("fitness_calendar_assignments_user_day_key").on(table.userId, table.dayKey),
]);

export const fitnessWorkoutLogs = sqliteTable("fitness_workout_logs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  exerciseId: text("exercise_id").notNull(),
  dayKey: text("day_key").notNull(),
  setNumber: integer("set_number").notNull(),
  reps: integer("reps").notNull(),
  weight: real("weight").notNull(),
  side: text("side"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});

export const fitnessExerciseNotes = sqliteTable("fitness_exercise_notes", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  exerciseId: text("exercise_id").notNull(),
  dayKey: text("day_key").notNull(),
  notes: text("notes").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});

export const fitnessWorkouts = sqliteTable("fitness_workouts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  externalId: text("external_id").notNull(),
  dayKey: text("day_key").notNull(),
  startedAt: integer("started_at").notNull(),
  endedAt: integer("ended_at").notNull(),
  durationSeconds: integer("duration_seconds").notNull(),
  name: text("name").notNull(),
  healthKitData: text("health_kit_data", { mode: "json" }),
  userMeta: text("user_meta", { mode: "json" }),
  source: text("source"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});
