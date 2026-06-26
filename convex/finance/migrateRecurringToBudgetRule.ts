/// <reference types="vite/client" />

/**
 * Migration: convert existing finance_recurring rows into linked
 * finance_budget_rules rows.
 *
 * This is a one-time migration that runs after schema changes. It:
 * 1. Finds all active, non-deleted, non-loan recurrings without a
 *    budgetRuleId.
 * 2. For each, checks if a budget rule already exists for the
 *    category. If not, creates a linked fixed budget rule using
 *    deriveActiveMonths logic (yearly/intervalYears get monthOfYear;
 *    other frequencies get all 12 months).
 * 3. Links the recurring to the budget rule via budgetRuleId.
 *
 * Run via: npx convex run finance/migrateRecurringToBudgetRule --push
 */

import { internalMutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import type { Id } from "../_generated/dataModel";

export const migrateRecurringToBudgetRule = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Internal migration: no auth required.
    const userId = (await ctx.db.query("users").take(1))[0]?._id;
    if (!userId) {
      return { created: 0, linked: 0, total: 0, error: "No users found" };
    }

    // Get all active, non-deleted recurrings without a budgetRuleId.
    // This includes loan-linked recurrings — they also need budget rules.
    const recurrings = await ctx.db
      .query("finance_recurring")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("isActive"), true),
          q.eq(q.field("budgetRuleId"), undefined),
        ),
      )
      .collect();

    let created = 0;
    let linked = 0;

    for (const recurring of recurrings) {
      // Resolve the user's active budget.
      const user = await ctx.db.get(userId);
      const budgetId = user?.activeBudgetId ?? null;
      if (!budgetId) {
        // No active budget — skip this recurring.
        continue;
      }

      // Derive pillar from recurring kind.
      const pillar = recurring.kind === "income" ? "income" : "expense";

      // Check if a budget rule already exists for this category.
      const existingRule = await ctx.db.query("finance_budget_rules")
        .withIndex("by_user_category", (q) =>
          q.eq("userId", userId).eq("categoryId", recurring.categoryId),
        )
        .first();

      let budgetRuleId: Id<"finance_budget_rules"> | undefined;

      if (existingRule && existingRule.isActive && !existingRule.isDeleted && existingRule.pillar === pillar) {
        // Rule exists — link to it.
        budgetRuleId = existingRule._id;
      } else if (!existingRule) {
        // No rule exists — create a linked fixed budget rule.
        const ruleId = await ctx.db.insert("finance_budget_rules", {
          userId,
          groupId: recurring.groupId,
          categoryId: recurring.categoryId,
          budgetId,
          pillar,
          kind: "fixed",
          amount: recurring.amount,
          frequency: recurring.frequency,
          monthOfYear: recurring.monthOfYear,
          isActive: true,
          isDeleted: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        budgetRuleId = ruleId;
        created++;
      }

      // Link the recurring to the budget rule.
      await ctx.db.patch(recurring._id, {
        budgetRuleId,
        updatedAt: Date.now(),
      });

      linked++;
    }

    return { created, linked, total: recurrings.length };
  },
});
