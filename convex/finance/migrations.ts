import { v } from "convex/values";
import { internalMutation, query } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { bumpWatermark } from "../sync/watermark";

const MONTHLY_BUDGET_CLEAR_BATCH = 200;

// One-off migration: planned budget per category is moving to the
// dedicated presupuestos view (finance_budget_rules). Clear the
// `monthlyBudget` field on every finance_categories row so the
// schema can drop the column afterwards.
//
// Run with:
//   npx convex run finance/migrations:clearCategoryMonthlyBudget
//
// Re-runnable: it only patches rows where the field is still set,
// and it re-schedules itself until the table is exhausted.
export const clearCategoryMonthlyBudget = internalMutation({
  handler: async (ctx) => {
    const docs = await ctx.db
      .query("finance_categories")
      .take(MONTHLY_BUDGET_CLEAR_BATCH);

    let cleared = 0;
    const ownersToBump = new Set<Id<"users">>();
    for (const doc of docs) {
      if (doc.monthlyBudget !== undefined) {
        await ctx.db.patch(doc._id, { monthlyBudget: undefined });
        ownersToBump.add(doc.userId);
        cleared += 1;
      }
    }

    for (const userId of ownersToBump) {
      await bumpWatermark(ctx, userId);
    }

    const isDone = docs.length < MONTHLY_BUDGET_CLEAR_BATCH;
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.finance.migrations.clearCategoryMonthlyBudget);
    }

    return { cleared, scanned: docs.length, isDone };
  },
});

export const stripOldCategoryFields = internalMutation({
  handler: async (ctx) => {
    const categories = await ctx.db
      .query("finance_categories")
      .collect();

    const ownersToBump = new Set<Id<"users">>();
    for (const cat of categories) {
      const patch: Record<string, unknown> = {};

      // Strip deprecated parentId field
      if (cat.parentId !== undefined) {
        patch.parentId = undefined;
      }

      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(cat._id, patch);
        ownersToBump.add(cat.userId);
      }
    }

    for (const userId of ownersToBump) {
      await bumpWatermark(ctx, userId);
    }

    return { migrated: categories.length };
  },
});

// ── Splits: legacy-data accounting ─────────────────────────────────────────
//
// The new split model (finance_split_items + isSplit) is now the
// default. The legacy splitGroupId / splitStatus path is left in
// place for backward compat. This query reports how many rows still
// use the legacy model so we can size a future deprecation PR.
//
// Run with:
//   npx convex run finance/migrations:countLegacySplitGroupRows
export const countLegacySplitGroupRows = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("finance_transactions").take(2000);
    const withSplitGroupId = all.filter((row) => row.splitGroupId);
    const byStatus: Record<string, number> = {};
    for (const row of withSplitGroupId) {
      const key = row.splitStatus ?? "unknown";
      byStatus[key] = (byStatus[key] ?? 0) + 1;
    }
    return {
      totalScanned: all.length,
      legacySplitRows: withSplitGroupId.length,
      byStatus,
    };
  },
});

// Forward-compat: any future ingestion path that writes
// finance_transactions MUST NOT set isSplit and MUST NOT write to
// finance_split_items. The split model is reserved for the in-app
// editor. If you add a new HTTP endpoint that pulls bank feeds into
// finance_transactions, leave isSplit unset and never create
// finance_split_items rows from it.
