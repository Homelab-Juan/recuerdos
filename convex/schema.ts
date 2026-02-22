import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const schema = defineSchema({
  ...authTables,
  tasks: defineTable({
    text: v.string(),
    isCompleted: v.boolean(),
  }),
  // One routine per user (their weekly plan)
  routines: defineTable({
    userId: v.id("users"),
    name: v.string(),
  }).index("by_user", ["userId"]),
  // Each day of the week inside a routine
  routineDays: defineTable({
    routineId: v.id("routines"),
    dayOfWeek: v.number(), // 0=Monday … 6=Sunday
    label: v.string(),     // e.g. "cubatope"
  }).index("by_routine", ["routineId"]),
  // Exercises assigned to a day
  exercises: defineTable({
    routineDayId: v.id("routineDays"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
    order: v.number(),
  }).index("by_day", ["routineDayId"]),
  // Logged sets during an actual workout session
  workoutLogs: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("exercises"),
    dayKey: v.string(),    // "YYYY-MM-DD"
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise_day", ["exerciseId", "dayKey"]),
});

export default schema;
