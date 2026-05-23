import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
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

      let inicialCategoryId: Id<"finance_categories">;
      const existingCategory = await ctx.db
        .query("finance_categories")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
        .filter((q) => q.eq(q.field("name"), "Inicial"))
        .first();

      if (existingCategory) {
        inicialCategoryId = existingCategory._id;
      } else {
        if (dryRun) {
          skipped += 1;
          continue;
        }
        const now = Date.now();
        inicialCategoryId = await ctx.db.insert("finance_categories", {
          userId,
          groupId: account.groupId,
          name: "Inicial",
          type: "income",
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        });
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
          categoryId: inicialCategoryId,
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
          categoryId: txData.categoryId,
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

    const accountsWithoutOrder = accounts.filter((a) => a.order === undefined);
    let patched = 0;

    for (let i = 0; i < accountsWithoutOrder.length; i++) {
      const account = accountsWithoutOrder[i];
      const existingMax = accounts
        .filter((a) => a.order !== undefined)
        .reduce((max, a) => Math.max(max, a.order!), -1);
      await ctx.db.patch(account._id, { order: existingMax + 1 + i });
      patched += 1;
    }

    return { patched, total: accountsWithoutOrder.length };
  },
});
