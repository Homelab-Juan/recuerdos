import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// ─── Index Strategy ───────────────────────────────────────────────────────────
//
//  routines          by_user [userId]              → list user's routines (O(n routines))
//  exercises         by_routine [routineId]         → all exercises for a template (O(n exercises))
//                    by_routine_order [routineId, order] → sorted fetch without client sort
//  calendarAssignments
//                    by_user_day [userId, dayKey]   → O(1) lookup of routine for a day
//                                                     also supports range scan for week view
//                    by_user_routine [userId, routineId] → "which days use this routine?"
//  workoutLogs       by_user_day [userId, dayKey]   → all sets for a user on a given day (batch)
//                    by_exercise_day [exerciseId, dayKey] → upsert lookup per set
//
// Uniqueness on calendarAssignments (userId, dayKey) is enforced at the
// application layer via upsert in assignRoutine mutation.  Convex does not
// expose declarative unique constraints, but a single O(1) indexed read
// before insert is equivalent and avoids a full-table scan.

const schema = defineSchema({
  ...authTables,
  tasks: defineTable({
    text: v.string(),
    isCompleted: v.boolean(),
  }),

  // ── Routine templates ─────────────────────────────────────────────────────
  // A routine is a reusable workout template ("Push A", "Leg Day", etc.).
  // It is NOT bound to any day of the week. Assignment is done via
  // calendarAssignments below.
  routines: defineTable({
    userId: v.id("users"),
    name: v.string(),
  }).index("by_user", ["userId"]),

  // ── Exercises belonging to a routine template ─────────────────────────────
  // Replacing the old (routineDays → exercises) two-level hierarchy with a
  // flat exercises-per-routine model. Each exercise knows its display order.
  exercises: defineTable({
    routineId: v.id("routines"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
    order: v.number(),
    // Optional feature flags (backward-compatible)
    trackSides: v.optional(v.boolean()),  // track left/right independently
    notes: v.optional(v.string()),        // free-text notes for the exercise
    // Soft-delete: set to Date.now() on deletion to preserve historical logs.
    // Active exercises always have this field absent or undefined.
    deletedAt: v.optional(v.number()),
  })
    .index("by_routine", ["routineId"])
    .index("by_routine_order", ["routineId", "order"]),

  // ── Calendar day → routine assignment ─────────────────────────────────────
  // Maps (userId, YYYY-MM-DD) → routineId.
  // Guarantees at most one routine per user per calendar day (upsert pattern).
  // Supporting two access patterns:
  //   1. Get routine for a specific day   → by_user_day (equality)
  //   2. Get all assignments for a week   → by_user_day (range scan on dayKey)
  //   3. Find days using a given routine  → by_user_routine
  calendarAssignments: defineTable({
    userId: v.id("users"),
    dayKey: v.string(),        // "YYYY-MM-DD"
    routineId: v.id("routines"),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_routine", ["userId", "routineId"]),

  // ── Workout logs ──────────────────────────────────────────────────────────
  // One document per (user × exercise × day × setNumber). Fetching all logs
  // for a day via by_user_day and distributing client-side costs 1 read
  // instead of N (one per exercise).
  workoutLogs: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("exercises"),
    dayKey: v.string(),        // "YYYY-MM-DD"
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
    // "left" | "right" when per-leg tracking is enabled; absent for unified sets.
    side: v.optional(v.union(v.literal("left"), v.literal("right"))),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise_day", ["exerciseId", "dayKey"])
    // O(1) set-level upsert without a broad filter scan.
    .index("by_exercise_day_set", ["exerciseId", "dayKey", "setNumber"]),

  // ── Per-day exercise notes ────────────────────────────────────────────────
  // One document per (user × exercise × day). Free-text notes logged while
  // working out ("me hice daño bajando mucho", etc.).
  // Access patterns:
  //   1. Get all notes for a day         → by_user_day (batch, like workoutLogs)
  //   2. Get last note for an exercise   → by_exercise desc on dayKey (single read)
  // Upsert enforced at application layer (read → insert-or-patch).
  exerciseNotes: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("exercises"),
    dayKey: v.string(),        // "YYYY-MM-DD"
    notes: v.string(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise", ["userId", "exerciseId"])
    .index("by_exercise_day", ["userId", "exerciseId", "dayKey"]),

  // ── HealthKit-compatible workouts ──────────────────────────────────────────
  // Synced workout sessions from Apple HealthKit (via public ingestion endpoint).
  // HealthKit fields are stored in `healthKitData` to keep them clearly separated
  // from user-supplied metadata (`userMeta`). This separation ensures clean migration
  // when HealthKit integration replaces the public endpoint.
  //
  // Idempotency: keyed by external `externalId` (workout id from source).
  // Access patterns:
  //   1. List workouts for a user         → by_user (for dashboard)
  //   2. Get workouts for a specific day  → by_user_day
  //   3. Lookup by externalId             → by_user_externalId (prevent duplicates)
  workouts: defineTable({
    userId: v.id("users"),
    externalId: v.string(),      // Stable deduplication key from ingestion source
    dayKey: v.string(),           // "YYYY-MM-DD" (derived from start time)
    startedAt: v.number(),        // Timestamp (ms) when workout started
    endedAt: v.number(),          // Timestamp (ms) when workout ended
    durationSeconds: v.number(),  // Total workout duration
    name: v.string(),             // Workout name (e.g., "Cycling", "Running")
    // HealthKit-sourced fields (future-proof, independent of ingestion mechanism)
    healthKitData: v.object({
      activeEnergyBurnedKJ: v.optional(v.number()),     // kJ
      avgHeartRate: v.optional(v.number()),             // bpm
      maxHeartRate: v.optional(v.number()),             // bpm
      minHeartRate: v.optional(v.number()),             // bpm
      intensity: v.optional(v.number()),                // unitless intensity metric
      temperature: v.optional(v.number()),              // °C
      humidity: v.optional(v.number()),                 // percentage
      // Raw arrays for histograms/detailed analysis (for future enhancements)
      heartRateData: v.optional(v.array(v.any())),     // Array of {date, avg, min, max, source, units}
      activeEnergyData: v.optional(v.array(v.any())),  // Array of {date, qty, source, units}
    }),
    // User-supplied metadata (survives HealthKit migration cleanly)
    userMeta: v.object({
      url: v.optional(v.string()),        // Video URL for workout session
      lugar: v.optional(v.string()),      // Location/place where workout was done
    }),
    // Audit fields
    source: v.optional(v.string()),       // "apple_healthkit", "public_ingestion", etc.
    createdAt: v.number(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),    // Soft-delete for data integrity
  })
    .index("by_user", ["userId"])
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_externalId", ["userId", "externalId"]),

  // ── Modular tracker primitives ─────────────────────────────────────────
  // These tables enable adding new life trackers (weight, calories, medication,
  // measurements, habits, inventory, etc.) without core schema rewrites.
  userTrackers: defineTable({
    userId: v.id("users"),
    type: v.string(),
    name: v.string(),
    enabled: v.boolean(),
    sortOrder: v.number(),
    config: v.any(),
    lastEventAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_enabled", ["userId", "enabled"])
    .index("by_user_type", ["userId", "type"])
    .index("by_user_lastEvent", ["userId", "lastEventAt"]),

  finance_groups: defineTable({
    name: v.string(),
    ownerId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"]),

  finance_group_members: defineTable({
    groupId: v.id("finance_groups"),
    userId: v.id("users"),
    role: v.optional(v.union(v.literal("owner"), v.literal("member"))),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_group", ["groupId"]),

  trackerEvents: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    trackerId: v.id("userTrackers"),
    trackerType: v.string(),
    occurredAt: v.number(),
    dayKey: v.string(),
    accountId: v.optional(v.id("trackerItems")),
    categoryId: v.optional(v.id("trackerItems")),
    toAccountId: v.optional(v.id("trackerItems")),
    loanId: v.optional(v.id("trackerItems")),
    savingId: v.optional(v.id("trackerItems")),
    transactionKind: v.optional(v.string()),
    amount: v.optional(v.number()),
    splitGroupId: v.optional(v.string()),
    splitStatus: v.optional(v.string()),
    externalRef: v.optional(v.string()),
    parentEventId: v.optional(v.id("trackerEvents")),
    cycleDay: v.optional(v.number()),
    cycleLength: v.optional(v.number()),
    data: v.any(),
    source: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_tracker_day", ["userId", "trackerId", "dayKey"])
    .index("by_user_tracker_time", ["userId", "trackerId", "occurredAt"])
    .index("by_user_account_time", ["userId", "accountId", "occurredAt"])
    .index("by_user_splitGroup", ["userId", "splitGroupId"])
    .index("by_group_tracker_time", ["groupId", "trackerType", "occurredAt"])
    .index("by_group_account_time", ["groupId", "accountId", "occurredAt"])
    .index("by_group_splitGroup", ["groupId", "splitGroupId"])
    .index("by_user_parent", ["userId", "parentEventId"])
    .index("by_user_parent_cycleDay", ["userId", "parentEventId", "cycleDay"]),

  trackerItems: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    trackerId: v.id("userTrackers"),
    trackerType: v.string(),
    parentId: v.optional(v.id("trackerItems")),
    name: v.string(),
    status: v.string(),
    attributes: v.any(),
    tags: v.optional(v.array(v.string())),
    archivedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_tracker", ["userId", "trackerId"])
    .index("by_user_tracker_type", ["userId", "trackerType"])
    .index("by_user_parent", ["userId", "parentId"])
    .index("by_group_tracker_type", ["groupId", "trackerType"])
    .index("by_group_parent", ["groupId", "parentId"])
    .index("by_user_name", ["userId", "name"])
    .index("by_user_tracker_status", ["userId", "trackerId", "status"]),

  trackerGoals: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    title: v.string(),
    metricKey: v.string(),
    startValue: v.optional(v.number()),
    targetValue: v.number(),
    desiredRate: v.optional(v.number()),
    unit: v.optional(v.string()),
    startDayKey: v.string(),
    estimatedGoalDayKey: v.optional(v.string()),
    active: v.boolean(),
    config: v.optional(v.any()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_tracker", ["userId", "trackerId"])
    .index("by_user_active", ["userId", "active"]),

  userIngestionSecrets: defineTable({
    userId: v.id("users"),
    secret: v.string(),
    createdAt: v.number(),
    rotatedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_secret", ["secret"]),

  ingestionRequestLogs: defineTable({
    userId: v.id("users"),
    requestHash: v.string(),
    monthKey: v.string(),
    receivedAt: v.number(),
    source: v.string(),
  })
    .index("by_user_hash", ["userId", "requestHash"])
    .index("by_user_receivedAt", ["userId", "receivedAt"]),
});

export default schema;
