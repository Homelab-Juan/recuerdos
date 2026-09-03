/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
// ⚠️ WARNING: This import MUST stay as `TABLES` from `../sync/index`.
// Do NOT replace with a local copy or a hardcoded list.
// During the watermark audit we intentionally use the source-of-truth
// export so that adding/removing a table in TABLE_MAP automatically
// updates this coverage test. A hardcoded copy would silently drift.
import { TABLES } from "../sync/index";

// Server-write-only tables (Finding #3 / Phase 2d Fix 1): a client push to
// these must be REJECTED by applyChanges, not silently accepted. Keeping the
// list here makes the two-phase assertion below explicit while still deriving
// the loop from the source-of-truth `TABLES` export.
const SERVER_WRITE_ONLY_TABLES = new Set(["finance_monthly_summaries", "sync_deletions"]);

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function getWatermark(
  t: any,
  userId: Id<"users">,
): Promise<number> {
  const result = await t
    .withIdentity({ subject: userId })
    .query(api.sync.watermark.watch, {});
  return result.ts;
}

describe("watermark coverage", () => {
  it("bumps watermark for every table in TABLE_MAP via applyChanges", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    // Seed prerequisite finance rows used by child tables.
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Test Category",
        createdAt: now,
        updatedAt: now,
      })
    );
    const budgetId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId,
        name: "Test Budget",
        createdAt: now,
        updatedAt: now,
      })
    );
    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId,
        name: "Test Goal",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
    );
    const recurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        name: "Test Recurring",
        amount: 100,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
    );
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Test Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-02-01",
        remainingPrincipal: 1200,
        createdAt: now,
        updatedAt: now,
      })
    );
    const transactionId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 50,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );
    const routineId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Test Routine" })
    );
    const exerciseId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_exercises", {
        routineId,
        name: "Test Exercise",
        sets: 3,
        reps: 10,
        order: 1,
      })
    );
    const trackerId = await t.run(async (ctx) =>
      ctx.db.insert("health_trackers", {
        userId,
        type: "weight",
        name: "Weight",
        enabled: true,
        sortOrder: 0,
        config: {},
      })
    );
    const emergencyFundId = await t.run(async (ctx) =>
      ctx.db.insert("finance_emergency_funds", {
        userId,
        kind: "emergency",
        name: "Seeded Emergency Fund",
        targetAmount: 1000,
        totalAllocated: 0,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      })
    );
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));

    // Map each table to a minimal valid insert payload.
    const payloads: Record<string, Record<string, unknown>> = {
      finance_transactions: {
        userId,
        accountId,
        amount: 10,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-02",
        createdAt: now,
        updatedAt: now,
      },
      finance_accounts: {
        userId,
        name: "Savings",
        type: "savings",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      },
      finance_categories: {
        userId,
        name: "Another Category",
        createdAt: now,
        updatedAt: now,
      },
      fitness_routines: { userId, name: "Another Routine" },
      fitness_exercises: {
        routineId,
        name: "Another Exercise",
        sets: 3,
        reps: 10,
        order: 2,
      },
      fitness_calendar_assignments: {
        userId,
        dayKey: "2026-07-17",
        routineId,
      },
      fitness_workout_logs: {
        userId,
        exerciseId,
        dayKey: "2026-07-17",
        setNumber: 1,
        reps: 10,
        weight: 50,
      },
      fitness_exercise_notes: {
        userId,
        exerciseId,
        dayKey: "2026-07-17",
        notes: "test note",
      },
      fitness_workouts: {
        userId,
        externalId: "ext-1",
        dayKey: "2026-07-17",
        startedAt: now,
        endedAt: now,
        durationSeconds: 3600,
        name: "Morning Run",
        healthKitData: {},
        userMeta: {},
        createdAt: now,
        updatedAt: now,
      },
      health_trackers: {
        userId,
        type: "steps",
        name: "Steps",
        enabled: true,
        sortOrder: 1,
        config: {},
      },
      health_events: {
        userId,
        trackerId,
        trackerType: "weight",
        occurredAt: now,
        dayKey: "2026-07-17",
        data: { entryType: "weight", weight: 70 },
        createdAt: now,
        updatedAt: now,
      },
      health_tracker_items: {
        userId,
        trackerId,
        trackerType: "weight",
        name: "Item",
        status: "active",
        attributes: {},
        createdAt: now,
        updatedAt: now,
      },
      finance_stores: {
        userId,
        name: "Test Store",
        createdAt: now,
        updatedAt: now,
      },
      finance_recurring: {
        userId,
        accountId,
        categoryId,
        name: "Another Recurring",
        amount: 20,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        parentRecurringId: undefined,
        installmentPercent: undefined,
        createdAt: now,
        updatedAt: now,
      },
      finance_loans: {
        userId,
        name: "Another Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-02-01",
        remainingPrincipal: 1200,
        createdAt: now,
        updatedAt: now,
      },
      finance_loan_rate_periods: {
        userId,
        loanId,
        startDate: "2026-01-01",
        rate: 5,
        origin: "agreed",
        createdAt: now,
      },
      finance_loan_amortization_events: {
        userId,
        loanId,
        dayKey: "2026-07-01",
        amount: 100,
        type: "partial",
        strategy: "reduce_term",
        fee: { type: "fixed", value: 0 },
        createdAt: now,
      },
      finance_budgets: {
        userId,
        name: "Another Budget",
        createdAt: now,
        updatedAt: now,
      },
      finance_loan_balance_adjustments: {
        userId,
        loanId,
        dayKey: "2026-08-04",
        bankBalance: 1080,
        reason: "Bank statement",
        createdAt: now,
        updatedAt: now,
      },
      finance_budget_rules: {
        userId,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      finance_goals: {
        userId,
        name: "Another Goal",
        pillar: "savings",
        targetAmount: 500,
        startDayKey: "2026-01-01",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      finance_investment_groups: {
        userId,
        name: "Index funds",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      finance_investment_assets: {
        userId,
        name: "Global ETF",
        assetType: "etf",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      finance_wealth_allocations: {
        userId,
        transactionId,
        pillar: "savings",
        purpose: "reserve_withdrawal",
        amount: -50,
        reserveId: emergencyFundId,
        recurringId,
        order: 0,
        createdAt: now,
        updatedAt: now,
      },
      finance_emergency_funds: {
        userId,
        kind: "emergency",
        name: "Another Emergency Fund",
        targetAmount: 1000,
        totalAllocated: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      finance_emergency_fund_allocations: {
        userId,
        emergencyFundId,
        accountId,
        amount: 100,
        createdAt: now,
        updatedAt: now,
      },
      finance_savings: {
        userId,
        name: "Vacation",
        targetAmount: 1000,
        createdAt: now,
        updatedAt: now,
      },
      finance_monthly_summaries: {
        userId,
        monthKey: "2026-07",
        income: 0,
        expense: 0,
        creditExpense: 0,
        netBalance: 0,
        categoryTotals: [],
        accountMovements: [],
        loanPayments: [],
        savingContributions: [],
        recurringTransactions: [],
        updatedAt: now,
      },
      finance_split_items: {
        transactionId,
        userId,
        order: 0,
        amount: 25,
      },
      finance_notifications: {
        userId,
        kind: "loan_rate_review",
        loanId,
        dayKey: "2026-07-01",
        createdAt: now,
      },
      share_grants: {
        ownerId: userId,
        granteeId: otherUser,
        domain: "finance",
        resourceType: "account",
        resourceId: String(accountId),
        createdAt: now,
      },
      user_preferences: {
        userId,
        key: "activeBudgetId",
        value: String(budgetId),
        updatedAt: now,
      },
      sync_deletions: {
        userId,
        tableName: "finance_transactions",
        recordId: String(transactionId),
        deletedAt: now,
      },
    };

    for (const tableName of TABLES) {
      const before = await getWatermark(t, userId);
      const payload = payloads[tableName];
      expect(payload).toBeDefined();
      const recordId = `coverage-${tableName}-${now}`;

      // Doc 14: an earlier finance_transactions iteration in this loop now
      // legitimately writes finance_account_balances / finance_monthly_summaries
      // via the sync-applied insert trigger, so a server-write-only table is no
      // longer guaranteed globally empty. Capture the pre-push count and assert
      // THIS rejected push adds nothing to it.
      const persistedBefore = SERVER_WRITE_ONLY_TABLES.has(tableName)
        ? await t.run(async (ctx) => {
            if (tableName === "sync_deletions") {
              return ctx.db.query("sync_deletions").collect();
            }
            return ctx.db.query("finance_monthly_summaries").collect();
          })
        : null;

      const result = await t
        .withIdentity({ subject: userId })
        .mutation(api.sync.index.applyChanges, {
          changes: [
            {
              tableName,
              recordId,
              operation: "insert" as const,
              payload,
              clientId: "coverage",
              clientTimestamp: now,
            },
          ],
        });

      if (SERVER_WRITE_ONLY_TABLES.has(tableName)) {
        // Finding #3 / Phase 2d Fix 1: these tables are computed/protocol-only,
        // so a client push must be REJECTED — not accepted and never persisted.
        expect(result.rejected).toEqual([recordId]);
        expect(result.accepted).toEqual([]);
        // Nothing may have been written to the target table BY THIS PUSH.
        const persistedAfter = await t.run(async (ctx) => {
          if (tableName === "sync_deletions") {
            return ctx.db.query("sync_deletions").collect();
          }
          return ctx.db.query("finance_monthly_summaries").collect();
        });
        expect(persistedAfter).toHaveLength(persistedBefore!.length);
        // And the watermark must NOT advance for this specific change.
        const after = await getWatermark(t, userId);
        expect(after).toBe(before);
      } else {
        expect(result.rejected).toEqual([]);
        const after = await getWatermark(t, userId);
        expect(after).toBeGreaterThan(before);
      }
    }
  });

  it("applies an old-device finance_emergency_funds payload without kind", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_emergency_funds",
            recordId: "legacy-fund",
            operation: "insert" as const,
            // Pre-m0018 device payload: no `kind` field at all. The per-kind
            // guard must treat it as `emergency` and accept it.
            payload: {
              userId,
              name: "Legacy Emergency Fund",
              targetAmount: 1000,
              totalAllocated: 0,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            },
            clientId: "legacy",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(["legacy-fund"]);
    const docs = await t.run(async (ctx) =>
      ctx.db
        .query("finance_emergency_funds")
        .withIndex("by_userId_isActive", (q) => q.eq("userId", userId))
        .collect()
    );
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBeUndefined();
  });

  it("applies an old-device finance_wealth_allocations payload without reserve references", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );
    const transactionId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 50,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );
    const before = await getWatermark(t, userId);

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_wealth_allocations",
            recordId: "legacy-alloc-line",
            operation: "insert" as const,
            // Pre-m0019 device payload: no `reserveId`/`recurringId` and only
            // the pre-Phase-C purpose literals. Must still apply.
            payload: {
              userId,
              transactionId,
              pillar: "savings",
              purpose: "fixed",
              amount: 25,
              order: 0,
              createdAt: now,
              updatedAt: now,
            },
            clientId: "legacy",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(["legacy-alloc-line"]);
    const after = await getWatermark(t, userId);
    expect(after).toBeGreaterThan(before);
    const docs = await t.run((ctx) =>
      ctx.db
        .query("finance_wealth_allocations")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .collect()
    );
    expect(docs).toHaveLength(1);
    expect(docs[0].purpose).toBe("fixed");
    expect(docs[0].reserveId).toBeUndefined();
    expect(docs[0].recurringId).toBeUndefined();
  });
});
