import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
    financePillarValidator,
    goalAllocationsValidator,
    recurringFrequencyValidator,
} from "./finance/validators";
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

const socialFriendRequestStatusValidator = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("rejected"),
  v.literal("expired"),
);

// ─── Index Strategy ───────────────────────────────────────────────────────────
//
//  fitness_routines        by_user [userId]                  → list user's routines
//  fitness_exercises       by_routine [routineId]             → all exercises for a template
//                           by_routine_order [routineId, order] → sorted fetch
//  fitness_calendar_assignments
//                           by_user_day [userId, dayKey]       → O(1) routine lookup for a day
//                           by_user_routine [userId, routineId] → "which days use this routine?"
//  fitness_workout_logs    by_user_day [userId, dayKey]       → all sets for a day
//                           by_exercise_day [exerciseId, dayKey] → upsert per set
//
// Uniqueness on fitness_calendar_assignments (userId, dayKey) is enforced at the
// application layer via upsert in assignRoutine mutation.  Convex does not
// expose declarative unique constraints, but a single O(1) indexed read
// before insert is equivalent and avoids a full-table scan.

const schema = defineSchema({
  ...authTables,
  // Override the auth-provided `users` table to add the
  // `activeBudgetId` field. The engine reads this when computing
  // `getBudgetTree` / `getPillarBubbleView` / `getBudgetTreeForYear`
  // — a null value means "no active budget", which the engine
  // surfaces as an empty tree + the UI as the empty-state.
  //
  // Synced across devices (it's in the DB, not in MMKV). One per
  // user (unique by definition — the `users` table is keyed by
  // user id). Set by `setActiveBudget` in
  // `convex/finance/budgets.ts`.
  users: defineTable({
    ...authTables.users.validator.fields,
    activeBudgetId: v.optional(v.id("finance_budgets")),
  })
    .index("email", ["email"])
    .index("phone", ["phone"]),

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

  social_grants: defineTable({
    ownerId: v.id("users"),
    granterId: v.id("users"),
    granteeType: v.union(v.literal("user"), v.literal("group")),
    granteeId: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    permissions: v.array(v.string()),
    materializationStatus: v.union(v.literal("pending"), v.literal("done")),
    isActive: v.boolean(),
    grantedAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_grantee", ["granteeType", "granteeId", "entityType", "isActive"])
    .index("by_owner_entity", ["ownerId", "entityType", "entityId", "isActive"])
    .index("by_entity", ["entityType", "entityId", "isActive"]),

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

  // ── Health trackers ─────────────────────────────────────────────────────
  // Tracks enabled health modules per user.
  health_trackers: defineTable({
    userId: v.id("users"),
    type: v.union(
      v.literal("weight"),
      v.literal("steps"),
      v.literal("calories"),
      v.literal("medication"),
      v.literal("measurement"),
    ),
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
    name: v.optional(v.string()),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("initial_balance"),
    ),
    toAccountId: v.optional(v.id("finance_accounts")),
    loanId: v.optional(v.id("finance_loans")),
    // Set when this transaction is a leg of a loan amortization event
    // (partial or full). The principal leg has `loanId` SET; the fee
    // leg has `loanId` UNSET. Both legs share the same
    // loanAmortizationEventId so the loan detail screen can group
    // them. The interest-breakdown engine filters by this field (via
    // finance_loan_amortization_events.principalTransactionId) so fee
    // transactions are NEVER passed in.
    loanAmortizationEventId: v.optional(v.id("finance_loan_amortization_events")),
    // PR 6: savingId can now point to either a legacy finance_savings
    // row or a new finance_goals row. New writes should use the goal's
    // id; old data still uses the savings id. The new engine reads
    // goalAllocations (canonical) and ignores this field.
    savingId: v.optional(
      v.union(v.id("finance_savings"), v.id("finance_goals")),
    ),
    recurringId: v.optional(v.id("finance_recurring")),
    storeId: v.optional(v.id("finance_stores")),
    splitGroupId: v.optional(v.string()),
    splitStatus: v.optional(v.union(v.literal("draft"), v.literal("final"))),
    // ── NEW: goal-oriented engine fields (PR 1, widen phase) ──────────
    pillar: v.optional(financePillarValidator),
    isSplit: v.optional(v.boolean()),
    goalAllocations: v.optional(goalAllocationsValidator),
    // ──────────────────────────────────────────────────────────────────
    externalRef: v.optional(v.string()),
    participants: v.optional(
      v.array(v.object({ userId: v.id("users"), share: v.number() })),
    ),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    occurredAt: v.number(),
    dayKey: v.string(),
    // User-facing wall-clock time-of-day, in the device's local tz,
    // formatted as "HH:mm" (24h). Pairs with `dayKey` (date) and
    // `occurredAt` (system-authoritative instant). This is purely
    // informational/display: it is NOT used by the billing-cycle
    // accumulation hook, which keys off `dayKey` only. Leaving
    // `occurredAt` as the system instant avoids accidentally moving
    // a transaction across a billing-cycle boundary when the user
    // enters a time-of-day (the cycle math reads `dayKey`, not
    // `occurredAt`).
    transactionTime: v.optional(v.string()),
    source: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Excludes this tx from bubbles/pillars/budget aggregations while
    // keeping it in the ledger and the per-account balance. Used by
    // the auto-generated credit-card payment transaction so it isn't
    // double-counted (the individual card transactions already are).
    excludeFromBudget: v.optional(v.boolean()),
    // The credit account (credit card) whose debt was reduced by
    // this auto-generated payment transaction. Set by
    // createAutoPaymentTransaction and the cycle-reopen path;
    // consumed by adjustCreditAccountBalance and (in a future
    // change) by computePostDayAdjustments for as-of-date reversal.
    creditCardPaymentCreditAccountId: v.optional(v.id("finance_accounts")),
    // Set when this tx's dayKey doesn't fall inside any known billing
    // cycle for its credit account (e.g. a historical back-dated
    // entry, or a future-dated one). Informational only; does not
    // affect budget math. Surfaces a "Not linked to a payment cycle"
    // badge in the transaction list. The dashboard's "live cycle
    // accumulation" hooks read this to decide whether to attempt a
    // reopen on a closed cycle.
    cycleAttributionStatus: v.optional(
      v.union(v.literal("unattributed")),
    ),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_time", ["userId", "occurredAt"])
    .index("by_user_account_time", ["userId", "accountId", "occurredAt"])
    .index("by_user_splitGroup", ["userId", "splitGroupId"])
    .index("by_user_store", ["userId", "storeId"])
    .index("by_group_time", ["groupId", "occurredAt"])
    .index("by_group_account_time", ["groupId", "accountId", "occurredAt"])
    .index("by_group_splitGroup", ["groupId", "splitGroupId"])
    .index("by_group_store", ["groupId", "storeId"])
    // by_group_day / by_account_day: dayKey-windowed reads for the budget
    // tree engine (budgetTree.ts), which buckets realized amounts by dayKey.
    // by_account_day also catches transactions on shared (grantee) accounts
    // owned by another user, which no user/group index can reach.
    .index("by_group_day", ["groupId", "dayKey"])
    .index("by_account_day", ["accountId", "dayKey"])
    .index("by_recurringId", ["recurringId"])
    .index("by_recurringId_dayKey", ["recurringId", "dayKey"])
    // by_loanId / by_savingId: let the dashboard compute per-loan "paid" and
    // per-goal "saved" totals by reading only that entity's transactions,
    // instead of scanning the whole transaction history.
    .index("by_loanId", ["loanId"])
    .index("by_savingId", ["savingId"])
    .index("by_user_cycleAttributionStatus", ["userId", "cycleAttributionStatus"]),

  // Maintained ledger: net movement per account, kept in sync by a DB
  // trigger on finance_transactions (convex/finance/functions.ts). Dashboard
  // balance reads use this instead of scanning the whole transaction table.
  // balance = account.initialBalance + movement.
  finance_account_balances: defineTable({
    accountId: v.id("finance_accounts"),
    movement: v.number(),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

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
    // Optional time-of-day on `paymentDay` at which the billing cycle
    // closes. Format "HH:mm" (e.g. "23:59" for the legacy default,
    // "00:13" for banks that close shortly after midnight). When
    // absent, the cycle's paymentAtMs falls back to 23:59 local on
    // paymentDay (see convex/finance/billingCycles.ts).
    closingTime: v.optional(v.string()),
    // IANA timezone in which `closingTime` is evaluated (e.g.
    // "Europe/Madrid"). Captured at credit-account creation from the
    // device timezone, editable. The cycle's paymentAtMs is computed
    // against this tz so the close instant is stable even if the
    // user travels or changes device settings. The cycle row
    // snapshots this value at open time so a mid-cycle edit to the
    // account does not shift the already-scheduled payment.
    timezone: v.optional(v.string()),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_type", ["userId", "type"])
    .index("by_parentAccountId", ["parentAccountId"]),

  finance_categories: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    parentIds: v.optional(v.array(v.id("finance_categories"))),
    // DEPRECATED: kept temporarily for migration — will be removed after
    parentId: v.optional(v.id("finance_categories")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
    // DEPRECATED: planned budget per category now lives in
    // finance_budget_rules (the dedicated presupuestos view). This
    // field is no longer written; run
    // `npx convex run finance/migrations:clearCategoryMonthlyBudget`
    // to clear existing rows, then drop this field in a follow-up
    // deploy.
    monthlyBudget: v.optional(v.number()),
    // System-managed categories (auto-created anchors) are hidden
    // from the user's category UI. The user can still reference one
    // by id if some other code path exposes it, but they can't
    // navigate to it from the category list or pick it from a form
    // picker. Used today only by the billing-cycle placeholder
    // category (see convex/finance/cyclePlaceholderCategory.ts);
    // the flag is generic so future system categories can use the
    // same mechanism.
    isSystem: v.optional(v.boolean()),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_parentId", ["parentId"]),

  finance_recurring: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    loanId: v.optional(v.id("finance_loans")),
    budgetRuleId: v.optional(v.id("finance_budget_rules")),
    name: v.string(),
    amount: v.number(),
    // "billing_cycle" is a bookkeeping kind for credit-card cycle
    // rows; the daily auto-recurring cron skips it (see
    // convex/finance/autoRecurring.ts) and the user-facing lists
    // filter it out. The cycle-close flow owns these rows.
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("billing_cycle"),
    ),
    frequency: recurringFrequencyValidator,
    dayOfMonth: v.number(),
    dayOfWeek: v.optional(v.number()),
    daysOfMonth: v.optional(v.array(v.number())),
    interval: v.optional(v.number()),
    monthOfYear: v.optional(v.number()),
    hour: v.number(),
    // When set, the recurring is defer-activated: the cron skips all
    // dates before this dayKey. Used by the "starts next month" toggle
    // on loan creation to defer the first payment to the next month.
    activateFromDayKey: v.optional(v.string()),
    isActive: v.boolean(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    // ── Billing-cycle fields (only set when kind === "billing_cycle") ──
    // The cycle lifecycle has two event instants — `resetAtMs` (when
    // accumulation stops and the next cycle opens) and `paymentAtMs`
    // (when the frozen total is paid into checking) — and four
    // states. See convex/finance/billingCycles.ts for the math and
    // convex/finance/cycleClose.ts for the lifecycle diagram.
    //
    //   "open"             = the cycle currently accumulating live
    //                        expense txs. One per credit account at a
    //                        time (the at-most-one invariant).
    //   "pending_payment"  = the cycle's range has ended (resetAtMs
    //                        fired) and accumulation has stopped, but
    //                        paymentAtMs hasn't fired yet — so the
    //                        auto-generated payment tx doesn't exist
    //                        yet. The next cycle has already opened
    //                        and is accumulating. Sits alongside the
    //                        new "open" cycle for the duration of the
    //                        "between reset and payment" window.
    //   "closed"           = payment has fired; the auto-generated
    //                        payment tx exists in the parent checking
    //                        account. Frozen, awaiting possible
    //                        late-tx reopen.
    //   "reopened"         = transient: a closed cycle that just
    //                        absorbed a late-tx reopen. Only visible
    //                        inside the atomic mutation that performs
    //                        the reopen; observers see "closed" again.
    cycleStatus: v.optional(
      v.union(
        v.literal("open"),
        v.literal("pending_payment"),
        v.literal("closed"),
        v.literal("reopened"),
      ),
    ),
    cycleStartDayKey: v.optional(v.string()),
    cycleEndDayKey: v.optional(v.string()),
    // Snapshot of the credit account's closingTime / timezone at the
    // moment the cycle was opened. Frozen for the cycle's lifetime so
    // mid-cycle user edits to the account don't shift the close
    // instant.
    closingTime: v.optional(v.string()),
    timezone: v.optional(v.string()),
    // Locale captured at open time, used at close time for the
    // auto-generated "Credit Card Payment {account}" category name.
    // Falls back to "es" in the safety-net cron (no client context).
    cycleLocale: v.optional(
      v.union(v.literal("es"), v.literal("en")),
    ),
    // The credit account this cycle belongs to. `accountId` points at
    // the parent checking account so the auto-recurring cron's
    // `isDueToday` would (defensively) target the checking account
    // if it ever ran on a cycle row — but it's filtered out before
    // reaching that code. `creditAccountId` is the canonical
    // relationship for cycle lookups.
    creditAccountId: v.optional(v.id("finance_accounts")),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_accountId", ["userId", "accountId"])
    // Shared-account access: a recurring created on an
    // account that the caller can see (their own, in their
    // group, or shared via grant) should also surface to the
    // caller — even when the recurring's userId is someone
    // else's (e.g. a grantee created the recurring on the
    // owner's shared account). Mirrors the
    // `by_accountId_isDeleted` index on `finance_loans`.
    .index("by_accountId_isDeleted", ["accountId", "isDeleted"])
    .index("by_loanId", ["loanId"])
    // Cycle lookups: "the current open cycle for this account" is a
    // single-row query against (creditAccountId, cycleStatus="open").
    // The contiguity invariant (see convex/finance/billingCycles.test.ts)
    // guarantees that at most one closed cycle's [start,end) range
    // contains any given dayKey, so .first() on the reopen-path query
    // is unambiguous.
    .index("by_creditAccountId_cycleStatus", ["creditAccountId", "cycleStatus"])
    .index("by_creditAccountId_cycleStartDayKey", ["creditAccountId", "cycleStartDayKey"]),

  finance_loans: defineTable({
    // ownership / scope
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),

    // core
    name: v.string(),
    startDate: v.string(),            // YYYY-MM-DD UTC
    termMonths: v.number(),
    paymentDay: v.number(),            // 1..31, 0 = last day of month

    // rate structure
    rateType: v.union(
      v.literal("fixed"),
      v.literal("variable"),
      v.literal("mixed"),
    ),
    // Only used when rateType === "mixed". Always counted as a whole
    // number of months from firstInstallmentDayKey, so the switch
    // ALWAYS lands on a paymentDay — no proration at the switch
    // (see plan §3 and the JSDoc on `proratedFirstInstallment`).
    mixedFixedMonths: v.optional(v.number()),
    initialRate: v.number(),           // TIN/APR, annual %, seeds the first rate period
    // Used when rateType === "variable" OR "mixed" (after the switch).
    nextReviewDate: v.optional(v.string()),   // YYYY-MM-DD
    lastReviewedAt: v.optional(v.string()),

    // cached engine outputs (regenerated on every rate review / amortization)
    currentInstallment: v.number(),          // regular French installment for the active tranche
    firstInstallment: v.number(),            // prorated first installment
    firstInstallmentDayKey: v.string(),      // the paymentDay-aligned first due date
    remainingPrincipal: v.number(),          // denormalized counter; updated on amortization events
    // The original disbursed amount. Stored on creation so the
    // on-the-fly "total paid" and "interest paid" computations can
    // reconstruct the schedule from `currentInstallment` + term +
    // startDate without depending on actual transactions. Loans
    // created before this field was added fall back to
    // `remainingPrincipal` in the read path.
    originalPrincipal: v.optional(v.number()),
    completedAt: v.optional(v.number()),     // set on full amortization; NOT the same as isDeleted
    // Maintained by the finance_transactions trigger (functions.ts).
    // Sum of all expense transactions referencing this loan, excluding
    // draft splits and soft-deletes. Avoids scanning by_loanId on
    // every dashboard load.
    totalPaid: v.optional(v.number()),

    // Import-mode fields. When isImport is true, the loan was registered
    // after having existed in the real world for some time — no past
    // transactions are created, firstInstallmentConsumedAt is set at
    // creation, and only future cron-fired installments are tracked.
    // installmentsAlreadyPaid is optional display-only (used exclusively
    // for the installmentsRemaining counter, never for financial math).
    isImport: v.optional(v.boolean()),
    importedAsOfDayKey: v.optional(v.string()),       // YYYY-MM-DD
    installmentsAlreadyPaid: v.optional(v.number()),  // display-only count

    // First-installment sentinel. Set by the auto-recurring cron the
    // first time the prorated first installment is generated. Unset on
    // creation. The presence of this field is the ONLY signal the
    // cron uses to decide which amount to write (prorated vs
    // current). It is NOT inferred from transaction history, so it
    // stays correct even if the user later edits or deletes the first
    // installment transaction.
    firstInstallmentConsumedAt: v.optional(v.number()),

    // Optional manual override of the prorated first installment.
    // When present, the engine writes this amount (instead of the
    // TIN/365 × days calculation) as the first transaction. Useful
    // when the bank applies value-date lag or other nuances that
    // don't match the simple-interest formula. The breakdown walker
    // treats 100% of the override as interest when the override
    // equals the engine's calculation, and as interest-plus-small-
    // principal otherwise (the bank's interpretation).
    firstInstallmentOverride: v.optional(v.number()),

    // When true, the first payment is interest-only even when
    // startDate already aligns with paymentDay (bank adds an
    // extra initial interest-only payment before the regular
    // French schedule). Defaults to false/absent.
    hasProrating: v.optional(v.boolean()),

    // shared
    recurringId: v.optional(v.id("finance_recurring")),
    counterpartyId: v.optional(v.id("users")),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_startDate", ["userId", "startDate"])
    .index("by_accountId_isDeleted", ["accountId", "isDeleted"])
    .index("by_userId_nextReviewDate", ["userId", "nextReviewDate"])
    .index("by_nextReviewDate", ["nextReviewDate"]),

  // Historical rate tranches for a loan. The first row per loan is
  // seeded by `createLoan` with `origin: "agreed"` and `startDate` =
  // loan.startDate. Subsequent rows are appended by `applyRateReview`
  // with `origin: "review"` and `startDate` = the review dayKey.
  // The active tranche at any date is the last one with
  // startDate <= dayKey (see `findActiveTranche` in loanMath.ts).
  finance_loan_rate_periods: defineTable({
    userId: v.id("users"),
    loanId: v.id("finance_loans"),
    startDate: v.string(),            // YYYY-MM-DD; the first day this rate applies
    rate: v.number(),                 // annual TIN/APR %
    origin: v.union(
      v.literal("agreed"),            // the initial agreed rate
      v.literal("review"),            // set by a variable-rate review
    ),
    createdAt: v.number(),
  })
    .index("by_loanId", ["loanId"])
    .index("by_loanId_startDate", ["loanId", "startDate"]),

  // One row per partial/full amortization event. `principalTransactionId`
  // and `feeTransactionId` are backpatched after the two
  // finance_transactions rows are inserted (see `recordAmortization`).
  // The fee leg has `loanId` UNSET on its transaction (so it is not
  // counted as a loan installment) and `loanAmortizationEventId` SET
  // (so the detail screen can group fee + principal legs together).
  finance_loan_amortization_events: defineTable({
    userId: v.id("users"),
    loanId: v.id("finance_loans"),
    dayKey: v.string(),               // YYYY-MM-DD of the payment
    amount: v.number(),               // the principal reduction
    type: v.union(v.literal("partial"), v.literal("full")),
    strategy: v.union(
      v.literal("reduce_installment"),
      v.literal("reduce_term"),
    ),
    fee: v.object({
      type: v.union(v.literal("fixed"), v.literal("percentage")),
      value: v.number(),
    }),
    principalTransactionId: v.optional(v.id("finance_transactions")),
    feeTransactionId: v.optional(v.id("finance_transactions")),
    createdAt: v.number(),
  })
    .index("by_loanId", ["loanId"])
    .index("by_loanId_dayKey", ["loanId", "dayKey"]),

  // In-app rate-review reminders, seeded by a daily Convex cron
  // (`seedRateReviewNotifications`). When `nextReviewDate` is within
  // 30 days, a `loan_rate_review` row is inserted; once the day
  // passes, the cron flips it to `loan_rate_overdue`. Users can
  // dismiss rows via `dismissLoanNotification`; the auto-recurring
  // path does NOT touch this table.
  finance_notifications: defineTable({
    userId: v.id("users"),
    kind: v.union(
      v.literal("loan_rate_review"),       // upcoming (within 30 days)
      v.literal("loan_rate_overdue"),      // past due
    ),
    loanId: v.id("finance_loans"),
    dayKey: v.string(),                    // the day the review falls due
    readAt: v.optional(v.number()),
    dismissedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_userId_kind", ["userId", "kind"])
    .index("by_userId_loanId_dayKey", ["userId", "loanId", "dayKey"]),

  finance_savings: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Maintained by the finance_transactions trigger (functions.ts).
    // Sum of all expense transactions referencing this saving, excluding
    // splits, draft splits, and soft-deletes. Avoids scanning by_savingId
    // on every dashboard load.
    totalSaved: v.optional(v.number()),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"])
    .index("by_userId_targetDate", ["userId", "targetDate"]),

  // Maintained by the finance_transactions trigger (functions.ts).
  // One row per (userId, monthKey) with pre-computed aggregates so the
  // dashboard doesn't scan `finance_transactions` on every load. Updated
  // on every transaction create/update/delete. Past months are frozen
  // (no more writes); the current month is progressively updated.
  finance_monthly_summaries: defineTable({
    userId: v.id("users"),
    monthKey: v.string(),                 // "YYYY-MM"
    income: v.number(),
    expense: v.number(),
    creditExpense: v.number(),
    netBalance: v.number(),
    categoryTotals: v.array(
      v.object({
        categoryId: v.id("finance_categories"),
        amount: v.number(),
      }),
    ),
    accountMovements: v.array(
      v.object({
        accountId: v.id("finance_accounts"),
        movement: v.number(),
      }),
    ),
    loanPayments: v.array(
      v.object({
        loanId: v.id("finance_loans"),
        amount: v.number(),
      }),
    ),
    savingContributions: v.array(
      v.object({
        savingId: v.union(v.id("finance_savings"), v.id("finance_goals")),
        amount: v.number(),
      }),
    ),
    recurringTransactions: v.array(
      v.object({
        recurringId: v.id("finance_recurring"),
        amount: v.number(),
      }),
    ),
    updatedAt: v.number(),
  })
    .index("by_userId_monthKey", ["userId", "monthKey"]),

  finance_stores: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_isDeleted", ["userId", "isDeleted"])
    .index("by_groupId_isDeleted", ["groupId", "isDeleted"]),

  // ── NEW (PR 1, widen phase) ────────────────────────────────────────
  // Dynamic goal records for the Savings / Investment pillars. The
  // canonical source for "how much is left, by when, pace required".
  // Replaces the dual usage of `trackerGoals` (with finance metricKey)
  // and the older `finance_savings` table. Both are migrated by the
  // backfill script (PR 2).
  finance_goals: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    pillar: v.union(v.literal("savings"), v.literal("investment")),
    categoryId: v.optional(v.id("finance_categories")),
    targetAmount: v.number(),
    startDayKey: v.string(),
    estimatedGoalDayKey: v.optional(v.string()),
    userMonthlyPace: v.optional(v.number()),
    isActive: v.boolean(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_active", ["userId", "isActive"])
    .index("by_user_pillar", ["userId", "pillar"])
    .index("by_user_pillar_active", ["userId", "pillar", "isActive"])
    .index("by_group", ["groupId"])
    .index("by_category", ["categoryId"]),

  // ── NEW (PR — dedicated budgets) ───────────────────────────────────
  // First-class budgets. A budget is a named container that owns a
  // set of `finance_budget_rules` (rules with `budgetId === this id`).
  // Users can have many budgets; one is "active" (see
  // `users.activeBudgetId`). The engine reads the active budget's
  // rules; if none is active, the engine returns an empty tree.
  //
  // A budget is shareable: a `social_share_grants` row with
  // `entityType: "budget"` and `entityId: <this id>` exposes the
  // budget (and its rules, and the categories those rules reference)
  // to the grantee with write enabled (the grantee can edit the
  // rules as if they were theirs). See
  // `convex/finance/shareTraversal.ts` for the cascade.
  //
  // `isDeleted` is the soft-delete tombstone; `archiveBudget`
  // flips it and cascades the rule's `budgetId` to null (the rule
  // becomes "unbudgeted", invisible to the engine) and clears
  // `users.activeBudgetId` if it matches.
  finance_budgets: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.string(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_group", ["groupId"]),

  // ── NEW (PR 1, widen phase) ────────────────────────────────────────
  // The execution layer linking a Category to a Pillar with a specific
  // kind (fixed monthly rule or dynamic goal). Decouples categories
  // from pillars so the same category can have, e.g., both an Expense
  // budget rule and a Savings goal rule.
  finance_budget_rules: defineTable({
    userId: v.id("users"),
    groupId: v.optional(v.id("finance_groups")),
    categoryId: v.id("finance_categories"),
    // The budget that owns this rule. Null = "unbudgeted" — the rule
    // exists but is not visible in any budget's bubbles. New rules
    // are auto-assigned to the user's active budget by
    // `createBudgetRule` (in `convex/finance/budgetRules.ts`); the
    // engine filter (in `getBudgetTree` / `getPillarBubbleView`)
    // scopes reads to the active budget.
    budgetId: v.optional(v.id("finance_budgets")),
    pillar: financePillarValidator,
    kind: v.union(
      v.literal("fixed"),
      v.literal("goal"),
      v.literal("one_month"),
    ),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    goalId: v.optional(v.id("finance_goals")),
    // Anchors a one_month rule to a specific month (YYYY-MM). Absent
    // for fixed/goal rules. The engine treats one_month rules with a
    // non-matching monthKey as zero-planned for the queried month.
    monthKey: v.optional(v.string()),
    // Target month (1-12) for yearly / intervalYears fixed rules.
    // Optional: legacy rules predating this field fall back to
    // `createdAt`. The engine applies the rule's full amount in
    // that month of every year, and zero in other months.
    monthOfYear: v.optional(v.number()),
    isActive: v.boolean(),
    isDeleted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_pillar_active", ["userId", "pillar", "isActive"])
    .index("by_user_category", ["userId", "categoryId"])
    .index("by_category", ["categoryId"])
    .index("by_goal", ["goalId"])
    .index("by_budget", ["budgetId"]),

  // ── NEW (PR 1, widen phase) ────────────────────────────────────────
  // Child rows of a finance_transaction. Used for the new "Split Bill"
  // UX: one bank charge, multiple category+amount lines. Replaces the
  // legacy `splitGroupId` model with a first-class join.
  finance_split_items: defineTable({
    transactionId: v.id("finance_transactions"),
    userId: v.id("users"),
    order: v.number(),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    savingId: v.optional(v.id("finance_goals")),
    note: v.optional(v.string()),
  })
    .index("by_transaction_order", ["transactionId", "order"])
    .index("by_user", ["userId"])
    .index("by_goal", ["savingId"]),

  trackerGoals: defineTable({
    userId: v.id("users"),
    trackerId: v.optional(v.id("health_trackers")),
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
    trackerId: v.id("health_trackers"),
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
    trackerId: v.id("health_trackers"),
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

  ingestion_secrets: defineTable({
    userId: v.id("users"),
    secret: v.string(),
    createdAt: v.number(),
    rotatedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_secret", ["secret"]),

  ingestion_logs: defineTable({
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
