import { Migrations } from "@convex-dev/migrations";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";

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
      if (tx.deletedAt) continue;
      if (tx.kind === "transfer") movement -= tx.amount;
      else if (tx.kind === "expense") movement -= tx.amount;
      else movement += tx.amount; // income, initial_balance
    }
    // Transfers into this account (toAccountId) from any user.
    for await (const tx of ctx.db.query("finance_transactions")) {
      if (tx.deletedAt || tx.kind !== "transfer" || tx.toAccountId !== account._id) continue;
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
