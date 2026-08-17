import { Migrations } from "@convex-dev/migrations";
import { components, internal } from "./_generated/api";
import type { DataModel, TableNames } from "./_generated/dataModel";

export const migrations = new Migrations<DataModel>(components.migrations);
export const run = migrations.runner();

/**
 * Backfill finance_account_balances from existing transactions. Iterates every
 * account and recomputes its net movement once, replacing any stale balance row.
 * Safe to re-run (idempotent per account).
 *
 * Uses `by_account_day` (no userId filter) so cross-user transactions on shared
 * accounts are included. The second loop scans all transfers to catch incoming
 * transfers from any user.
 */
export const backfillAccountBalances = migrations.define({
  table: "finance_accounts",
  migrateOne: async (ctx, account) => {
    let movement = 0;
    // All transactions on this account, regardless of who created them.
    for await (const tx of ctx.db
      .query("finance_transactions")
      .withIndex("by_account_day", (q) => q.eq("accountId", account._id))) {
      if (tx.kind === "transfer") movement -= tx.amount;
      else if (tx.kind === "expense") movement -= tx.amount;
      else movement += tx.amount; // income, initial_balance
    }
    // Transfers into this account (toAccountId) from any user.
    for await (const tx of ctx.db.query("finance_transactions")) {
      if (tx.kind !== "transfer" || tx.toAccountId !== account._id) continue;
      movement += tx.amount;
    }
    const existing = await ctx.db
      .query("finance_account_balances")
      .withIndex("by_account", (q) => q.eq("accountId", account._id))
      .unique();
    const now = Date.now();
    if (existing) {
      if (existing.movement !== movement) await ctx.db.patch(existing._id, { movement, updatedAt: now });
    } else {
      await ctx.db.insert("finance_account_balances", { accountId: account._id, movement, updatedAt: now });
    }
  },
});

export const runBackfill = migrations.runner(internal.migrations.backfillAccountBalances);

// Wealth migration: transfer categories are presentation-only legacy data.
// Clearing them is idempotent and preserves the transaction ledger and account
// balances. The new allocation tables are populated only by newly confirmed
// transfer edits; historical rows remain available for later review.
export const normalizeWealthTransfers = migrations.define({
  table: "finance_transactions",
  migrateOne: async (ctx, tx) => {
    if (tx.kind !== "transfer" || tx.categoryId === undefined) return;
    await ctx.db.patch(tx._id, { categoryId: undefined, updatedAt: Date.now() });
  },
});

export const runNormalizeWealthTransfers = migrations.runner(internal.migrations.normalizeWealthTransfers);

// ── Backfill updatedAt for tables that gained it via sync strategy fix ───────
//
// Before July 2026, 11 tables used timeField: "_creationTime" in
// TABLE_SYNC_STRATEGY even though they support UPDATE/DELETE. The schema
// now includes `updatedAt: v.optional(v.number())` with a `by_*_updatedAt`
// index. Existing docs created before this fix don't have `updatedAt` set,
// so they won't be returned by the sync pull's `.gte("updatedAt", since)`
// query. This migration backfills `updatedAt = _creationTime` for every
// doc that lacks it.

function backfillUpdatedAtFactory(table: TableNames) {
  return migrations.define({
    table,
    migrateOne: async (ctx, doc) => {
      if ((doc as Record<string, unknown>).updatedAt === undefined) {
        await ctx.db.patch(doc._id, { updatedAt: doc._creationTime });
      }
    },
  });
}

export const backfillUpdatedAt_fitness_routines = backfillUpdatedAtFactory("fitness_routines");
export const backfillUpdatedAt_fitness_exercises = backfillUpdatedAtFactory("fitness_exercises");
export const backfillUpdatedAt_fitness_calendar_assignments = backfillUpdatedAtFactory("fitness_calendar_assignments");
export const backfillUpdatedAt_fitness_workout_logs = backfillUpdatedAtFactory("fitness_workout_logs");
export const backfillUpdatedAt_fitness_exercise_notes = backfillUpdatedAtFactory("fitness_exercise_notes");
export const backfillUpdatedAt_health_trackers = backfillUpdatedAtFactory("health_trackers");
export const backfillUpdatedAt_finance_split_items = backfillUpdatedAtFactory("finance_split_items");
export const backfillUpdatedAt_finance_notifications = backfillUpdatedAtFactory("finance_notifications");
export const backfillUpdatedAt_share_grants = backfillUpdatedAtFactory("share_grants");
export const backfillUpdatedAt_finance_loan_rate_periods = backfillUpdatedAtFactory("finance_loan_rate_periods");
export const backfillUpdatedAt_finance_loan_amortization_events = backfillUpdatedAtFactory("finance_loan_amortization_events");

export const runBackfillUpdatedAtAll = migrations.runner([
  internal.migrations.backfillUpdatedAt_fitness_routines,
  internal.migrations.backfillUpdatedAt_fitness_exercises,
  internal.migrations.backfillUpdatedAt_fitness_calendar_assignments,
  internal.migrations.backfillUpdatedAt_fitness_workout_logs,
  internal.migrations.backfillUpdatedAt_fitness_exercise_notes,
  internal.migrations.backfillUpdatedAt_health_trackers,
  internal.migrations.backfillUpdatedAt_finance_split_items,
  internal.migrations.backfillUpdatedAt_finance_notifications,
  internal.migrations.backfillUpdatedAt_share_grants,
  internal.migrations.backfillUpdatedAt_finance_loan_rate_periods,
  internal.migrations.backfillUpdatedAt_finance_loan_amortization_events,
]);
