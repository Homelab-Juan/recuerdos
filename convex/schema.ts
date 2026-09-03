import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
    financePillarValidator,
    goalAllocationsValidator,
    recurringFrequencyValidator,
} from "./finance/validators";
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
  // Synced across devices (it's in the DB, not in local KV storage). One per
  // user (unique by definition — the `users` table is keyed by
  // user id). Set by `setActiveBudget` in
  // `convex/finance/budgets.ts`.
  users: defineTable({
    ...authTables.users.validator.fields,
    activeBudgetId: v.optional(v.id("finance_budgets")),
    syncEncryptionSalt: v.optional(v.string()),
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

  // ── Unified sharing (redesign) ────────────────────────────────────
  // A single, flat bilateral grant: `ownerId` shares one resource with
  // `granteeId`. Authorization is at the resource root; each domain
  // resolves what a grant makes accessible (see convex/finance/access.ts).
  // Revocation = hard delete of the row. No contracts/traversal/groups.
  share_grants: defineTable({
    ownerId: v.id("users"),
    granteeId: v.id("users"),
    domain: v.string(),
    resourceType: v.string(),
    resourceId: v.string(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_grantee_domain", ["granteeId", "domain"])
    .index("by_owner_grantee", ["ownerId", "granteeId"])
    .index("by_resource", ["domain", "resourceType", "resourceId"])
    .index("by_owner_resource", [
      "ownerId",
      "domain",
      "resourceType",
      "resourceId",
    ])
    .index("by_owner_updatedAt", ["ownerId", "updatedAt"])
    .index("by_grantee_updatedAt", ["granteeId", "updatedAt"]),

  fitness_routines: defineTable({
    userId: v.id("users"),
    name: v.string(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  fitness_exercises: defineTable({
    routineId: v.id("fitness_routines"),
    name: v.string(),
    sets: v.number(),
    reps: v.number(),
    order: v.number(),
    trackSides: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_routine", ["routineId"])
    .index("by_routine_order", ["routineId", "order"])
    .index("by_routine_updatedAt", ["routineId", "updatedAt"]),

  fitness_calendar_assignments: defineTable({
    userId: v.id("users"),
    dayKey: v.string(),
    routineId: v.id("fitness_routines"),
    updatedAt: v.optional(v.number()),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_user_routine", ["userId", "routineId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  fitness_workout_logs: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("fitness_exercises"),
    dayKey: v.string(),
    setNumber: v.number(),
    reps: v.number(),
    weight: v.number(),
    side: v.optional(v.union(v.literal("left"), v.literal("right"))),
    updatedAt: v.optional(v.number()),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise_day", ["exerciseId", "dayKey"])
    .index("by_exercise_day_set", ["exerciseId", "dayKey", "setNumber"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  fitness_exercise_notes: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("fitness_exercises"),
    dayKey: v.string(),
    notes: v.string(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_exercise", ["userId", "exerciseId"])
    .index("by_exercise_day", ["userId", "exerciseId", "dayKey"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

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
    .index("by_user_externalId", ["userId", "externalId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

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
    updatedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_enabled", ["userId", "enabled"])
    .index("by_user_type", ["userId", "type"])
    .index("by_user_lastEvent", ["userId", "lastEventAt"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  finance_transactions: defineTable({
    userId: v.id("users"),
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
    // by_account_day: dayKey-windowed reads for the budget tree engine
    // (budgetTree.ts), which buckets realized amounts by dayKey. Also
    // catches transactions on shared (grantee) accounts owned by another
    // user, which no user index can reach.
    .index("by_account_day", ["accountId", "dayKey"])
    .index("by_accountId_updatedAt", ["accountId", "updatedAt"])
    .index("by_recurringId", ["recurringId"])
    .index("by_recurringId_dayKey", ["recurringId", "dayKey"])
    // by_loanId / by_savingId: let the dashboard compute per-loan "paid" and
    // per-goal "saved" totals by reading only that entity's transactions,
    // instead of scanning the whole transaction history.
    .index("by_loanId", ["loanId"])
    .index("by_savingId", ["savingId"])
    .index("by_user_cycleAttributionStatus", ["userId", "cycleAttributionStatus"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  // Maintained ledger: net movement per account, kept in sync by a DB
  // trigger on finance_transactions (convex/finance/functions.ts). Dashboard
  // balance reads use this instead of scanning the whole transaction table.
  // balance = account.initialBalance + movement.
  finance_account_balances: defineTable({
    accountId: v.id("finance_accounts"),
    movement: v.number(),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

  finance_accounts: defineTable({
    userId: v.id("users"),
    name: v.string(),
    type: v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit")),
    currency: v.string(),
    initialBalance: v.number(),
    currentBalance: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    parentAccountId: v.optional(v.id("finance_accounts")),
    creditLimit: v.optional(v.number()),
    paymentDay: v.optional(v.number()),
    resetDay: v.optional(v.number()),
    installmentMonths: v.optional(v.number()),
    interestRate: v.optional(v.number()),
    closingTime: v.optional(v.string()),
    timezone: v.optional(v.string()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_type", ["userId", "type"])
    .index("by_parentAccountId", ["parentAccountId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_categories: defineTable({
    userId: v.id("users"),
    name: v.string(),
    parentIds: v.optional(v.array(v.id("finance_categories"))),
    parentId: v.optional(v.id("finance_categories")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
    monthlyBudget: v.optional(v.number()),
    isSystem: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_parentId", ["parentId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_recurring: defineTable({
    userId: v.id("users"),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    loanId: v.optional(v.id("finance_loans")),
    budgetRuleId: v.optional(v.id("finance_budget_rules")),
    name: v.string(),
    amount: v.number(),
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
    activateFromDayKey: v.optional(v.string()),
    weekendRule: v.optional(v.union(v.literal("none"), v.literal("next"), v.literal("previous"))),
    isActive: v.boolean(),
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
    // ── Installment split (phase A1) ──
    // A split obligation is one parent row (the total: `amount = Σ
    // children`, `parentRecurringId` null, `isActive: false` — an
    // obligation container, never a posting target) plus N child rows
    // (dated installments: `parentRecurringId` → the parent,
    // `installmentPercent`, actual `amount`, normal recurrence,
    // `isActive: true`). Single level: a child can never have children.
    parentRecurringId: v.optional(v.id("finance_recurring")),
    installmentPercent: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_accountId", ["userId", "accountId"])
    // Shared-account access: a recurring created on an
    // account that the caller can see (their own, in their
    // group, or shared via grant) should also surface to the
    // caller — even when the recurring's userId is someone
    // else's (e.g. a grantee created the recurring on the
    // owner's shared account). Mirrors the
    // `by_accountId` index on `finance_loans`.
    .index("by_accountId", ["accountId"])
    .index("by_parentRecurringId", ["parentRecurringId"])
    .index("by_loanId", ["loanId"])
    // Cycle lookups: "the current open cycle for this account" is a
    // single-row query against (creditAccountId, cycleStatus="open").
    // The contiguity invariant (see convex/finance/billingCycles.test.ts)
    // guarantees that at most one closed cycle's [start,end) range
    // contains any given dayKey, so .first() on the reopen-path query
    // is unambiguous.
    .index("by_creditAccountId_cycleStatus", ["creditAccountId", "cycleStatus"])
    .index("by_creditAccountId_cycleStartDayKey", ["creditAccountId", "cycleStartDayKey"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_loans: defineTable({
    userId: v.id("users"),
    accountId: v.optional(v.id("finance_accounts")),
    name: v.string(),
    startDate: v.string(),
    termMonths: v.number(),
    paymentDay: v.number(),
    rateType: v.union(v.literal("fixed"), v.literal("variable"), v.literal("mixed")),
    mixedFixedMonths: v.optional(v.number()),
    initialRate: v.number(),
    nextReviewDate: v.optional(v.string()),
    lastReviewedAt: v.optional(v.string()),
    currentInstallment: v.number(),
    firstInstallment: v.number(),
    firstInstallmentDayKey: v.string(),
    remainingPrincipal: v.number(),
    originalPrincipal: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    totalPaid: v.optional(v.number()),
    isImport: v.optional(v.boolean()),
    importedAsOfDayKey: v.optional(v.string()),
    installmentsAlreadyPaid: v.optional(v.number()),
    firstInstallmentConsumedAt: v.optional(v.number()),
    firstInstallmentOverride: v.optional(v.number()),
    hasProrating: v.optional(v.boolean()),
    recurringId: v.optional(v.id("finance_recurring")),
    counterpartyId: v.optional(v.id("users")),
    weekendRule: v.optional(v.union(v.literal("none"), v.literal("next"), v.literal("previous"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_startDate", ["userId", "startDate"])
    .index("by_accountId", ["accountId"])
    .index("by_userId_nextReviewDate", ["userId", "nextReviewDate"])
    .index("by_nextReviewDate", ["nextReviewDate"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_loan_rate_periods: defineTable({
    userId: v.id("users"),
    loanId: v.id("finance_loans"),
    startDate: v.string(),
    rate: v.number(),
    origin: v.union(v.literal("agreed"), v.literal("review")),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_loanId", ["loanId"])
    .index("by_loanId_startDate", ["loanId", "startDate"])
    .index("by_loanId_updatedAt", ["loanId", "updatedAt"]),

  finance_loan_amortization_events: defineTable({
    userId: v.id("users"),
    loanId: v.id("finance_loans"),
    dayKey: v.string(),
    amount: v.number(),
    type: v.union(v.literal("partial"), v.literal("full")),
    strategy: v.union(v.literal("reduce_installment"), v.literal("reduce_term")),
    fee: v.object({ type: v.union(v.literal("fixed"), v.literal("percentage")), value: v.number() }),
    principalTransactionId: v.optional(v.id("finance_transactions")),
    feeTransactionId: v.optional(v.id("finance_transactions")),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_loanId", ["loanId"])
    .index("by_loanId_dayKey", ["loanId", "dayKey"])
    .index("by_loanId_updatedAt", ["loanId", "updatedAt"]),

  finance_loan_balance_adjustments: defineTable({
    userId: v.id("users"),
    loanId: v.id("finance_loans"),
    dayKey: v.string(),
    bankBalance: v.number(),
    reason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_loanId", ["loanId"])
    .index("by_loanId_dayKey", ["loanId", "dayKey"])
    .index("by_loanId_updatedAt", ["loanId", "updatedAt"]),

  finance_notifications: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("loan_rate_review"), v.literal("loan_rate_overdue")),
    loanId: v.id("finance_loans"),
    dayKey: v.string(),
    readAt: v.optional(v.number()),
    dismissedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_userId_kind", ["userId", "kind"])
    .index("by_userId_loanId_dayKey", ["userId", "loanId", "dayKey"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_savings: defineTable({
    userId: v.id("users"),
    name: v.string(),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    totalSaved: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_targetDate", ["userId", "targetDate"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_monthly_summaries: defineTable({
    userId: v.id("users"),
    monthKey: v.string(),
    income: v.number(),
    expense: v.number(),
    creditExpense: v.number(),
    netBalance: v.number(),
    categoryTotals: v.array(v.object({ categoryId: v.id("finance_categories"), amount: v.number() })),
    accountMovements: v.array(v.object({ accountId: v.id("finance_accounts"), movement: v.number() })),
    loanPayments: v.array(v.object({ loanId: v.id("finance_loans"), amount: v.number() })),
    savingContributions: v.array(v.object({ savingId: v.union(v.id("finance_savings"), v.id("finance_goals")), amount: v.number() })),
    recurringTransactions: v.array(v.object({ recurringId: v.id("finance_recurring"), amount: v.number() })),
    updatedAt: v.number(),
  })
    .index("by_userId_monthKey", ["userId", "monthKey"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_stores: defineTable({
    userId: v.id("users"),
    name: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_goals: defineTable({
    userId: v.id("users"),
    name: v.string(),
    pillar: v.union(v.literal("savings"), v.literal("investment")),
    categoryId: v.optional(v.id("finance_categories")),
    purpose: v.optional(v.union(v.literal("goal"), v.literal("emergency_fund"), v.literal("expense_saving"))),
    recurringId: v.optional(v.id("finance_recurring")),
    targetAmount: v.number(),
    startDayKey: v.string(),
    estimatedGoalDayKey: v.optional(v.string()),
    userMonthlyPace: v.optional(v.number()),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_active", ["userId", "isActive"])
    .index("by_user_pillar", ["userId", "pillar"])
    .index("by_user_pillar_active", ["userId", "pillar", "isActive"])
    .index("by_category", ["categoryId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  finance_investment_groups: defineTable({
    userId: v.id("users"),
    name: v.string(),
    parentGroupId: v.optional(v.id("finance_investment_groups")),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_parentGroupId", ["parentGroupId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_investment_assets: defineTable({
    userId: v.id("users"),
    name: v.string(),
    assetType: v.union(
      v.literal("etf"), v.literal("index_fund"), v.literal("stock"),
      v.literal("bond"), v.literal("cryptocurrency"), v.literal("cash_like"), v.literal("other"),
    ),
    symbol: v.optional(v.string()),
    provider: v.optional(v.string()),
    parentGroupId: v.optional(v.id("finance_investment_groups")),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_parentGroupId", ["parentGroupId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_wealth_allocations: defineTable({
    userId: v.id("users"),
    transactionId: v.id("finance_transactions"),
    pillar: v.union(v.literal("savings"), v.literal("investment")),
    // `emergency_fund` + `expense_saving` mirror the local
    // `SavingsAllocationPurpose` union (withdrawal lines emitted by
    // useFundsSource); `reserve_withdrawal` + `provisioning_drawdown` are
    // the Phase C reserve-ledger tags; the former two literals are the
    // investment-side union.
    purpose: v.union(v.literal("fixed"), v.literal("goal"), v.literal("asset"), v.literal("free"), v.literal("emergency_fund"), v.literal("expense_saving"), v.literal("reserve_withdrawal"), v.literal("provisioning_drawdown")),
    amount: v.number(),
    goalId: v.optional(v.id("finance_goals")),
    assetId: v.optional(v.id("finance_investment_assets")),
    reserveId: v.optional(v.id("finance_emergency_funds")),
    recurringId: v.optional(v.id("finance_recurring")),
    order: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_transaction_order", ["transactionId", "order"])
    .index("by_userId", ["userId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"]),

  finance_budgets: defineTable({
    userId: v.id("users"),
    name: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  // ── Reserves (virtual allocation, never moves real money) ─────────────────
  // One table generalizes to two reserve kinds (`emergency` | `provisioning`;
  // m0018 dropped the local partial unique index that backed the former global
  // singleton). At most one ACTIVE reserve per (userId, kind), enforced in
  // `applyChanges` per kind. `kind` is optional: rows/devices that predate
  // m0018 carry no field and count as `emergency`.
  finance_emergency_funds: defineTable({
    userId: v.id("users"),
    kind: v.optional(v.union(v.literal("emergency"), v.literal("provisioning"))),
    name: v.string(),
    targetAmount: v.number(),
    totalAllocated: v.number(),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_updatedAt", ["userId", "updatedAt"])
    .index("by_userId_isActive", ["userId", "isActive"]),

  finance_emergency_fund_allocations: defineTable({
    userId: v.id("users"),
    emergencyFundId: v.id("finance_emergency_funds"),
    accountId: v.id("finance_accounts"),
    amount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_updatedAt", ["userId", "updatedAt"])
    .index("by_fund", ["emergencyFundId"])
    .index("by_user_account", ["userId", "accountId"]),

  finance_budget_rules: defineTable({
    userId: v.id("users"),
    categoryId: v.id("finance_categories"),
    budgetId: v.optional(v.id("finance_budgets")),
    pillar: financePillarValidator,
    kind: v.union(v.literal("fixed"), v.literal("goal"), v.literal("one_month")),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    goalId: v.optional(v.id("finance_goals")),
    monthKey: v.optional(v.string()),
    monthOfYear: v.optional(v.number()),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_pillar_active", ["userId", "pillar", "isActive"])
    .index("by_user_category", ["userId", "categoryId"])
    .index("by_category", ["categoryId"])
    .index("by_goal", ["goalId"])
    .index("by_budget", ["budgetId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  user_preferences: defineTable({
    userId: v.id("users"),
    key: v.string(),
    value: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId", "key"])
    .index("by_user_creationTime", ["userId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  finance_split_items: defineTable({
    transactionId: v.id("finance_transactions"),
    userId: v.id("users"),
    order: v.number(),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    savingId: v.optional(v.id("finance_goals")),
    note: v.optional(v.string()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_transaction_order", ["transactionId", "order"])
    .index("by_user", ["userId"])
    .index("by_goal", ["savingId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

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
    .index("by_user_parent_cycleDay", ["userId", "parentEventId", "cycleDay"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

  health_tracker_items: defineTable({
    userId: v.id("users"),
    trackerId: v.id("health_trackers"),
    trackerType: v.union(v.literal("weight"), v.literal("steps"), v.literal("calories"), v.literal("medication"), v.literal("measurement")),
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
    .index("by_user_tracker_status", ["userId", "trackerId", "status"])
    .index("by_user_updatedAt", ["userId", "updatedAt"]),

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

  // ── Sync delete log ─────────────────────────────────────────────────────
  // Records every hard-delete performed by a user so other devices can be
  // told to remove the same row. Unlike soft deletes, this keeps the main
  // tables clean while still allowing deletes to propagate through the sync
  // pull stream. Old deletions can be garbage-collected once all devices have
  // pulled past them.
  sync_deletions: defineTable({
    userId: v.id("users"),
    tableName: v.string(),
    recordId: v.string(),
    deletedAt: v.number(),
  })
    .index("by_user_deletedAt", ["userId", "deletedAt"])
    .index("by_record", ["tableName", "recordId"])
    .index("by_record_user", ["tableName", "recordId", "userId"]),

  // ── Sync watermarks ───────────────────────────────────────────────────────
  // One small document per user that is bumped on every write to a synced
  // table. Clients subscribe reactively to this (and to the watermarks of
  // users who share data with them) to trigger near-instant cross-device sync
  // without subscribing to all 23+ domain tables.
  sync_watermarks: defineTable({
    userId: v.id("users"),
    ts: v.number(),
  })
    .index("by_user", ["userId"]),
});

export default schema;
