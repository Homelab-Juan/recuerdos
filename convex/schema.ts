import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { entityRootValidator } from "./shared/social/validators";
import {
    workoutActiveEnergyDataValidator,
    workoutHeartRateDataValidator,
} from "./shared/workoutData";

const healthWeightEventDataValidator = v.object({
  entryType: v.literal("weight"),
  weight: v.number(),
  note: v.optional(v.string()),
  sourceDetail: v.optional(v.string()),
});

const healthStepsEventDataValidator = v.object({
  entryType: v.literal("steps"),
  steps: v.number(),
  note: v.optional(v.string()),
  sourceDetail: v.optional(v.string()),
});

const healthCaloriesEventDataValidator = v.object({
  entryType: v.literal("calories"),
  calories: v.number(),
  note: v.optional(v.string()),
  sourceDetail: v.optional(v.string()),
});

const healthMeasurementValuesValidator = v.object({
  systolic: v.optional(v.number()),
  diastolic: v.optional(v.number()),
  glucose: v.optional(v.number()),
});

const healthMeasurementPayloadValidator = v.object({
  type: v.union(v.literal("blood_pressure"), v.literal("glucose")),
  values: healthMeasurementValuesValidator,
  unit: v.string(),
  note: v.optional(v.string()),
});

const healthInjectionPayloadValidator = v.object({
  medication: v.string(),
  doseMg: v.number(),
  site: v.string(),
  cycleLength: v.optional(v.number()),
  notes: v.optional(v.string()),
});

const healthSideEffectEntryValidator = v.object({
  effect: v.string(),
  severity: v.optional(v.number()),
});

const healthInjectionDayEffectsPayloadValidator = v.object({
  sideEffects: v.array(healthSideEffectEntryValidator),
  notes: v.optional(v.string()),
});

const healthMeasurementLegacyPayloadValidator = v.union(
  v.object({
    systolic: v.number(),
    diastolic: v.number(),
    note: v.optional(v.string()),
  }),
  v.object({
    glucose: v.number(),
    note: v.optional(v.string()),
  }),
);

const trackerEventDataValidator = v.union(
  healthWeightEventDataValidator,
  healthStepsEventDataValidator,
  healthCaloriesEventDataValidator,
  v.object({
    entryType: v.literal("measurements"),
    body_fat: v.optional(v.number()),
    waist: v.optional(v.number()),
    hips: v.optional(v.number()),
    chest: v.optional(v.number()),
    arms: v.optional(v.number()),
    thighs: v.optional(v.number()),
    calves: v.optional(v.number()),
    neck: v.optional(v.number()),
    note: v.optional(v.string()),
  }),
  v.object({
    entryType: v.literal("health"),
    subType: v.literal("injection"),
    payload: healthInjectionPayloadValidator,
  }),
  v.object({
    entryType: v.literal("health"),
    subType: v.literal("injection_day_effects"),
    payload: healthInjectionDayEffectsPayloadValidator,
  }),
  v.object({
    entryType: v.literal("health"),
    subType: v.literal("measurement"),
    payload: healthMeasurementPayloadValidator,
  }),
  v.object({
    entryType: v.literal("health"),
    subType: v.literal("blood_pressure"),
    payload: healthMeasurementLegacyPayloadValidator,
  }),
  v.object({
    entryType: v.literal("health"),
    subType: v.literal("blood_glucose"),
    payload: healthMeasurementLegacyPayloadValidator,
  }),
  v.object({
    entryType: v.literal("injection"),
    medication: v.string(),
    doseMg: v.number(),
    site: v.string(),
  }),
  v.object({
    entryType: v.literal("side_effects"),
    sideEffects: v.array(v.string()),
    notes: v.optional(v.string()),
  }),
);

const healthStepsTrackerConfigValidator = v.object({
  unit: v.optional(v.literal("steps")),
  goalDaily: v.optional(v.number()),
  monthlyGoalDailySteps: v.optional(v.number()),
});

const healthWeightTrackerConfigValidator = v.object({
  unit: v.optional(v.literal("kg")),
});

const healthCaloriesTrackerConfigValidator = v.object({
  unit: v.optional(v.literal("cal")),
  goalDaily: v.optional(v.number()),
  goalDailyCalories: v.optional(v.number()),
});

const healthMedicationTrackerConfigValidator = v.object({
  selectedMedication: v.optional(
    v.union(
      v.literal("mounjaro"),
      v.literal("ozempic"),
      v.literal("wegovy"),
      v.literal("zepbound"),
      v.literal("semaglutide"),
      v.literal("tirzepatide"),
      v.literal("none"),
    ),
  ),
  intervalDays: v.optional(v.number()),
});

const healthMeasurementTrackerConfigValidator = v.object({
  fields: v.optional(v.array(v.string())),
});

const userTrackerConfigValidator = v.union(
  healthStepsTrackerConfigValidator,
  healthWeightTrackerConfigValidator,
  healthCaloriesTrackerConfigValidator,
  healthMedicationTrackerConfigValidator,
  healthMeasurementTrackerConfigValidator,
);

const socialFriendRequestStatusValidator = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("rejected"),
  v.literal("expired"),
);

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

  // ── Social graph ────────────────────────────────────────────────────────
  // Canonical friendship state is stored separately from user-local metadata.
  social_friends: defineTable({
    userLow: v.id("users"),
    userHigh: v.id("users"),
    friendSince: v.number(),
  })
    .index("by_userLow", ["userLow"])
    .index("by_userHigh", ["userHigh"])
    .index("by_pair", ["userLow", "userHigh"]),

  social_friend_requests: defineTable({
    fromUserId: v.id("users"),
    toUserId: v.id("users"),
    status: socialFriendRequestStatusValidator,
    inviteToken: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_toUser_status", ["toUserId", "status"])
    .index("by_fromUser", ["fromUserId"])
    .index("by_fromUser_status", ["fromUserId", "status"])
    .index("by_inviteToken", ["inviteToken"]),

  social_friend_request_locks: defineTable({
    userLow: v.id("users"),
    userHigh: v.id("users"),
    pairToken: v.string(),
    activeRequestId: v.optional(v.id("social_friend_requests")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_pair", ["userLow", "userHigh"])
    .index("by_pairToken", ["pairToken"]),

  social_friend_profiles: defineTable({
    ownerUserId: v.id("users"),
    friendUserId: v.id("users"),
    nickname: v.optional(v.string()),
    muted: v.optional(v.boolean()),
    archived: v.optional(v.boolean()),
  }).index("by_owner_friend", ["ownerUserId", "friendUserId"]),

  social_groups: defineTable({
    name: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_creator", ["createdBy"]),

  social_group_members: defineTable({
    groupId: v.id("social_groups"),
    userId: v.id("users"),
    role: v.union(v.literal("owner"), v.literal("member")),
    status: v.union(
      v.literal("invited"),
      v.literal("accepted"),
      v.literal("removed"),
    ),
    invitedAt: v.number(),
    joinedAt: v.optional(v.number()),
  })
    .index("by_group", ["groupId"])
    .index("by_user", ["userId"])
    .index("by_group_user", ["groupId", "userId"])
    .index("by_group_status", ["groupId", "status"])
    .index("by_user_status", ["userId", "status"]),

  social_group_invites: defineTable({
    groupId: v.id("social_groups"),
    membershipId: v.id("social_group_members"),
    userId: v.id("users"),
    inviterId: v.id("users"),
    tokenId: v.string(),
    issuedAt: v.number(),
    expiresAt: v.number(),
    redeemedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    status: v.union(
      v.literal("pending"),
      v.literal("redeemed"),
      v.literal("expired"),
      v.literal("revoked"),
    ),
  })
    .index("by_tokenId", ["tokenId"])
    .index("by_membership", ["membershipId"])
    .index("by_group_user", ["groupId", "userId"]),

  social_share_grants: defineTable({
    ownerId: v.id("users"),
    granterId: v.id("users"),
    granteeId: v.id("users"),
    root: entityRootValidator,
    isActive: v.boolean(),
    grantedAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_granter_grantee_domain", [
      "granterId",
      "granteeId",
      "root.domainId",
    ])
    .index("by_grantee_domain", ["granteeId", "root.domainId"])
    .index("by_grantee_entity", [
      "granteeId",
      "root.domainId",
      "root.entityType",
      "root.entityId",
    ]),

  social_group_grants: defineTable({
    ownerId: v.id("users"),
    granterId: v.id("users"),
    groupId: v.id("social_groups"),
    scope: v.union(
      v.object({ type: v.literal("domain"), domainId: v.string() }),
      v.object({ type: v.literal("entity"), root: entityRootValidator }),
    ),
    capabilities: v.array(v.string()),
    isActive: v.boolean(),
    grantedAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_granter_group", ["granterId", "groupId"])
    .index("by_group", ["groupId"]),

  social_share_revocations: defineTable({
    grantId: v.string(),
    grantTable: v.union(
      v.literal("social_share_grants"),
      v.literal("social_group_grants"),
    ),
    revokedAt: v.number(),
    revokedBy: v.id("users"),
    cleanupStatus: v.union(v.literal("pending"), v.literal("complete")),
    cleanupAttemptCount: v.optional(v.number()),
    cleanupLastAttemptAt: v.optional(v.number()),
    cleanupLastError: v.optional(v.string()),
  }).index("by_grant", ["grantId"]),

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
      heartRateData: v.optional(v.array(workoutHeartRateDataValidator)),     // Array of {date, avg, min, max, source, units}
      activeEnergyData: v.optional(v.array(workoutActiveEnergyDataValidator)),  // Array of {date, qty, source, units}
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

  fitness_routines: defineTable({
    userId: v.id("users"),
    name: v.string(),
  }).index("by_user", ["userId"]),

  fitness_exercises: defineTable({
    routineId: v.id("fitness_routines"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
    order: v.number(),
    trackSides: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_routine", ["routineId"])
    .index("by_routine_order", ["routineId", "order"]),

  fitness_calendar_assignments: defineTable({
    userId: v.id("users"),
    dayKey: v.string(),
    routineId: v.id("fitness_routines"),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_routine", ["userId", "routineId"]),

  fitness_workout_logs: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("fitness_exercises"),
    dayKey: v.string(),
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
    side: v.optional(v.union(v.literal("left"), v.literal("right"))),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise_day", ["exerciseId", "dayKey"])
    .index("by_exercise_day_set", ["exerciseId", "dayKey", "setNumber"]),

  fitness_exercise_notes: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("fitness_exercises"),
    dayKey: v.string(),
    notes: v.string(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise", ["userId", "exerciseId"])
    .index("by_exercise_day", ["userId", "exerciseId", "dayKey"]),

  fitness_workouts: defineTable({
    userId: v.id("users"),
    externalId: v.string(),
    dayKey: v.string(),
    startedAt: v.number(),
    endedAt: v.number(),
    durationSeconds: v.number(),
    name: v.string(),
    healthKitData: v.object({
      activeEnergyBurnedKJ: v.optional(v.number()),
      avgHeartRate: v.optional(v.number()),
      maxHeartRate: v.optional(v.number()),
      minHeartRate: v.optional(v.number()),
      intensity: v.optional(v.number()),
      temperature: v.optional(v.number()),
      humidity: v.optional(v.number()),
      heartRateData: v.optional(v.array(workoutHeartRateDataValidator)),
      activeEnergyData: v.optional(v.array(workoutActiveEnergyDataValidator)),
    }),
    userMeta: v.object({
      url: v.optional(v.string()),
      lugar: v.optional(v.string()),
    }),
    source: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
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

  finance_transactions: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.id("finance_accounts"),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("loan_payment"),
      v.literal("saving"),
      v.literal("initial_balance"),
    ),
    toAccountId: v.optional(v.id("finance_accounts")),
    loanId: v.optional(v.id("finance_loans")),
    savingId: v.optional(v.id("finance_savings")),
    splitGroupId: v.optional(v.string()),
    splitStatus: v.optional(v.union(v.literal("draft"), v.literal("final"))),
    externalRef: v.optional(v.string()),
    participants: v.optional(
      v.array(v.object({ userId: v.id("users"), share: v.number() })),
    ),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    occurredAt: v.number(),
    dayKey: v.string(),
    source: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_time", ["userId", "occurredAt"])
    .index("by_user_account_time", ["userId", "accountId", "occurredAt"])
    .index("by_user_splitGroup", ["userId", "splitGroupId"])
    .index("by_group_time", ["groupId", "occurredAt"])
    .index("by_group_account_time", ["groupId", "accountId", "occurredAt"])
    .index("by_group_splitGroup", ["groupId", "splitGroupId"]),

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

  finance_accounts: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    type: v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit")),
    currency: v.string(),
    initialBalance: v.number(),
    currentBalance: v.number(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    parentAccountId: v.optional(v.id("finance_accounts")),
    creditLimit: v.optional(v.number()),
    paymentDay: v.optional(v.number()),
    resetDay: v.optional(v.number()),
    installmentMonths: v.optional(v.number()),
    interestRate: v.optional(v.number()),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_type", ["userId", "type"])
    .index("by_parentAccountId", ["parentAccountId"]),

  finance_account_orders: defineTable({
    userId: v.id("users"),
    accountId: v.id("finance_accounts"),
    order: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_accountId", ["userId", "accountId"])
    .index("by_userId_order", ["userId", "order"]),

  finance_categories: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan")),
    parentId: v.optional(v.id("finance_categories")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_type", ["userId", "type"])
    .index("by_parentId", ["parentId"]),

  finance_recurring: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    name: v.string(),
    amount: v.number(),
    kind: v.union(v.literal("income"), v.literal("expense")),
    frequency: v.literal("monthly"),
    dayOfMonth: v.number(),
    hour: v.number(),
    isActive: v.boolean(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_accountId", ["userId", "accountId"]),

  finance_loans: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),
    name: v.string(),
    principal: v.number(),
    interestRate: v.number(),
    termMonths: v.number(),
    startDate: v.string(),
    monthlyPayment: v.number(),
    type: v.union(v.literal("external"), v.literal("internal")),
    counterpartyId: v.optional(v.id("users")),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_startDate", ["userId", "startDate"])
    .index("by_accountId_isDeleted", ["accountId", "isDeleted"]),

  finance_savings: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_targetDate", ["userId", "targetDate"]),

  trackerEvents: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.union(
      v.literal("weight"),
      v.literal("steps"),
      v.literal("calories"),
      v.literal("medication"),
      v.literal("measurement"),
    ),
    occurredAt: v.number(),
    dayKey: v.string(),
    parentEventId: v.optional(v.id("trackerEvents")),
    cycleDay: v.optional(v.number()),
    cycleLength: v.optional(v.number()),
    data: trackerEventDataValidator,
    source: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_tracker_day", ["userId", "trackerId", "dayKey"])
    .index("by_user_tracker_time", ["userId", "trackerId", "occurredAt"])
    .index("by_user_parent", ["userId", "parentEventId"])
    .index("by_user_parent_cycleDay", ["userId", "parentEventId", "cycleDay"]),

  trackerItems: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.union(
      v.literal("weight"),
      v.literal("steps"),
      v.literal("calories"),
      v.literal("medication"),
      v.literal("measurement"),
    ),
    parentId: v.optional(v.id("trackerItems")),
    name: v.string(),
    status: v.union(v.literal("active"), v.literal("archived")),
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
    config: v.optional(v.object({
      note: v.optional(v.string()),
      color: v.optional(v.string()),
      icon: v.optional(v.string()),
    })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_tracker", ["userId", "trackerId"])
    .index("by_user_active", ["userId", "active"]),

  health_events: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.union(
      v.literal("weight"),
      v.literal("steps"),
      v.literal("calories"),
      v.literal("medication"),
      v.literal("measurement"),
    ),
    occurredAt: v.number(),
    dayKey: v.string(),
    parentEventId: v.optional(v.id("health_events")),
    cycleDay: v.optional(v.number()),
    cycleLength: v.optional(v.number()),
    data: trackerEventDataValidator,
    source: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_tracker_day", ["userId", "trackerId", "dayKey"])
    .index("by_user_tracker_time", ["userId", "trackerId", "occurredAt"])
    .index("by_user_parent", ["userId", "parentEventId"])
    .index("by_user_parent_cycleDay", ["userId", "parentEventId", "cycleDay"]),

  health_tracker_items: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.union(
      v.literal("weight"),
      v.literal("steps"),
      v.literal("calories"),
      v.literal("medication"),
      v.literal("measurement"),
    ),
    parentId: v.optional(v.id("health_tracker_items")),
    name: v.string(),
    status: v.union(v.literal("active"), v.literal("archived")),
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
    .index("by_user_name", ["userId", "name"])
    .index("by_user_tracker_status", ["userId", "trackerId", "status"]),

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
