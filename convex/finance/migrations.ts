import { v } from "convex/values";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureTrackerByType } from "../shared/trackerUtils";
import {
    dayKeyToUtcMs,
    FINANCE_TRACKER_TYPES,
    type FinanceTransactionData,
} from "./transactionHelpers";

const MAX_MIGRATION_ROWS = 500;

export const migrateInitialBalancesToTransactions = mutation({
  args: {
    dryRun: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { dryRun, limit }) => {
    const userId = await requireAuth(ctx);

    const safeLimit = Math.max(10, Math.min(limit ?? 300, MAX_MIGRATION_ROWS));
    const accounts = await ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(safeLimit);

    const accountsWithInitialBalance = accounts.filter((a) => a.initialBalance !== 0 && a.type !== "credit");

    let scanned = 0;
    let migrated = 0;
    let skipped = 0;
    let errors = 0;

    for (const account of accountsWithInitialBalance) {
      scanned += 1;

      const existingInitialTx = await ctx.db
        .query("trackerEvents")
        .withIndex("by_user_account_time", (q) =>
          q.eq("userId", userId).eq("accountId", account._id),
        )
        .filter((q) => q.eq(q.field("source"), "initial_balance"))
        .collect();

      const activeInitialTx = existingInitialTx.find((tx) => !tx.deletedAt);
      if (activeInitialTx) {
        skipped += 1;
        continue;
      }

      if (dryRun) {
        migrated += 1;
        continue;
      }

      try {
        const transactionTracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction, "Finance Transactions", { currency: "EUR" });
        const now = Date.now();
        const dayKey = new Date().toISOString().split("T")[0];
        const occurredAt = Math.max(dayKeyToUtcMs(dayKey), now);

        const txData: FinanceTransactionData = {
          accountId: account._id,
          amount: Math.abs(account.initialBalance),
          kind: "initial_balance",
        };

        await ctx.db.insert("trackerEvents", {
          userId,
          groupId: account.groupId,
          trackerId: transactionTracker._id,
          trackerType: FINANCE_TRACKER_TYPES.transaction,
          occurredAt,
          dayKey,
          accountId: txData.accountId,
          categoryId: undefined,
          toAccountId: txData.toAccountId,
          loanId: txData.loanId,
          savingId: txData.savingId,
          transactionKind: txData.kind,
          amount: txData.amount,
          splitGroupId: txData.splitGroupId,
          splitStatus: txData.splitStatus,
          externalRef: txData.externalRef,
          parentEventId: undefined,
          cycleDay: undefined,
          cycleLength: undefined,
          data: txData,
          source: "initial_balance",
          tags: undefined,
          deletedAt: undefined,
          createdAt: now,
          updatedAt: now,
        });

        migrated += 1;
      } catch {
        errors += 1;
      }
    }

    return {
      scanned,
      migrated,
      skipped,
      errors,
      dryRun: Boolean(dryRun),
    };
  },
});

export const backfillAccountOrders = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);

    const accounts = await ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .collect();

    const existingOrders = await ctx.db
      .query("finance_account_orders")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    const existingOrderMap = new Map(existingOrders.map((o) => [o.accountId, o]));

    let inserted = 0;
    let maxOrder = existingOrders.reduce((max, o) => Math.max(max, o.order), -1);

    for (const account of accounts) {
      if (existingOrderMap.has(account._id)) continue;

      const legacyOrder = (account as any).order as number | undefined;
      const order = legacyOrder ?? ++maxOrder;
      if (legacyOrder !== undefined && legacyOrder > maxOrder) {
        maxOrder = legacyOrder;
      }

      await ctx.db.insert("finance_account_orders", {
        userId,
        accountId: account._id,
        order,
      });
      inserted += 1;
    }

    return { inserted, total: accounts.length };
  },
});
