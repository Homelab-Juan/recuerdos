// ── Archive from a month (detonate into one_month rules) ───────────────────
//
// The plain `archiveBudgetRule` wipes the rule for every month, which
// destroys the past — June and July's historical budget display goes
// to zero the moment the user deletes "the August budget". This
// mutation detaches the rule at a specific month: past months are
// frozen as individual one_month rules (preserving the historical
// amount), the from-month becomes a one_month rule with the
// requested amount (default 0 = the deletion), and the original is
// archived. Future months are intentionally NOT auto-created — the
// user creates a new rule if they want one.
//
//   before (monthly 100 EUR, created March 2026):
//     Mar May Jul Aug Sep
//     100 100 100 100 100
//
//   after archiveBudgetRuleFromMonth({ ruleId, fromMonthKey: "2026-08" }):
//     Mar May Jul Aug Sep
//     100 100 100   0   0   (Mar-May-Jul are one_month rules; the
//                              original fixed rule is archived; Sep has
//                              no rule until the user creates one)
//
// Behaviour by kind:
//   - kind: "one_month"  → just archive (the rule is already
//                          month-specific; detonation is a no-op).
//   - kind: "goal"       → reject (goals are timeline-driven;
//                          "delete for this month" doesn't fit).
//   - kind: "fixed"      → detonate as described above.

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";
import { enumerateMonths, enumerateYearlyMonths, validateMonthKeyShape } from "./monthKeys";
import { assertUserCanWrite } from "./transactionHelpers";

const MAX_SCOPED_QUERY_ROWS = 300;

const MAX_PAST_MONTHS_TO_PRESERVE = 60; // 5 years of history, hard cap

export const archiveBudgetRuleFromMonth = mutation({
  args: {
    ruleId: v.id("finance_budget_rules"),
    fromMonthKey: v.string(),
    /**
     * The amount for the `fromMonthKey` one_month rule. Default 0
     * (the deletion). The user can pass a non-zero amount if they
     * want to keep a placeholder value for the deleted month.
     */
    fromAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
        validateMonthKeyShape(args.fromMonthKey);

    const rule = await ctx.db.get(args.ruleId);
    if (!rule) {
      throw new Error("Regla no encontrada");
    }
    await assertUserCanWrite(ctx, rule, userId, "category", rule.categoryId);

    // one_month: already month-specific, just hard-delete.
    if (rule.kind === "one_month") {
      await ctx.db.delete(args.ruleId);
      return { ok: true, detached: false };
    }

    // goal: reject. Goal rules are timeline-driven; the
    // "delete for this month" mental model doesn't apply.
    if (rule.kind === "goal") {
      throw new Error(
        "No se puede eliminar un mes específico de una regla-meta",
      );
    }

    // fixed: detonate. The rule must have an amount to preserve.
    if (rule.amount == null) {
      throw new Error("La regla no tiene importe");
    }
    if (rule.pillar !== "income" && rule.pillar !== "expense") {
      // Defensive: the engine only emits fixed rows for income/expense
      // (savings/investment are goal-only). The validator on create
      // already enforces this; this guard makes the detonation's
      // contract explicit.
      throw new Error("La detonación solo aplica a reglas de income/expense");
    }

    const fromAmount = args.fromAmount ?? 0;
    if (fromAmount < 0) {
      throw new Error("fromAmount debe ser >= 0");
    }

    // Compute the rule's effective "start" month. The rule was
    // created at some timestamp; the start is that timestamp's
    // monthKey. Past one_month rules are inserted for every
    // month in [start, fromMonthKey) — capped at
    // MAX_PAST_MONTHS_TO_PRESERVE so very old rules don't
    // explode into hundreds of rows.
    const startDate = new Date(rule.createdAt);
    const startMonthKey = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, "0")}`;

    if (startMonthKey > args.fromMonthKey) {
      // The from-month is BEFORE the rule's creation month — the
      // rule was never active here. The user probably meant a
      // different month. Reject to avoid a confusing UI state.
      throw new Error(
        `El mes ${args.fromMonthKey} es anterior a la creación de la regla (${startMonthKey})`,
      );
    }

    // Enumerate the past months to preserve. For monthly
    // rules, every month in the range contributes. For
    // yearly / intervalYears, only the months matching
    // `monthOfYear` contribute — the rule's amount only
    // applies in those months. This is what makes a yearly
    // Aug-only rule detonate to a 2-row past (Aug 2024 + Aug
    // 2025) instead of 23 rows.
    const isYearly =
      rule.frequency === "yearly" || rule.frequency === "intervalYears";
    const monthOfYear = rule.monthOfYear;
    let pastMonthKeys: string[];
    if (isYearly) {
      if (monthOfYear === undefined) {
        // Legacy yearly rule without `monthOfYear`: fall
        // back to the createdAt month (matches the engine's
        // engine-level fallback for the same case).
        const fallbackMonth = new Date(rule.createdAt).getUTCMonth() + 1;
        pastMonthKeys = enumerateYearlyMonths(
          startMonthKey,
          args.fromMonthKey,
          fallbackMonth,
        );
      } else {
        pastMonthKeys = enumerateYearlyMonths(
          startMonthKey,
          args.fromMonthKey,
          monthOfYear,
        );
      }
    } else {
      pastMonthKeys = enumerateMonths(startMonthKey, args.fromMonthKey);
    }
    if (pastMonthKeys.length > MAX_PAST_MONTHS_TO_PRESERVE) {
      // Keep only the most recent MAX_PAST_MONTHS_TO_PRESERVE
      // months. Older history is dropped — extremely old rules
      // would otherwise create hundreds of one_month rows.
      pastMonthKeys = pastMonthKeys.slice(-MAX_PAST_MONTHS_TO_PRESERVE);
    }

    // Reject if any of the past months (or the from-month) already
    // has a one_month rule for this (user, category, pillar). The
    // user can archive those first.
    const existingOneMonth = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_user_pillar_active", (q: any) =>
        q.eq("userId", userId).eq("pillar", rule.pillar).eq("isActive", true),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    const conflicting = existingOneMonth.find(
      (r: Doc<"finance_budget_rules">) =>
        r._id !== rule._id &&
        r.categoryId === rule.categoryId &&
        r.kind === "one_month" &&
        r.monthKey !== undefined &&
        (pastMonthKeys.includes(r.monthKey) || r.monthKey === args.fromMonthKey),
    );
    if (conflicting) {
      throw new Error(
        `Ya existe una regla puntual para ${conflicting.monthKey}; archívala primero`,
      );
    }

    const now = Date.now();

    // Insert past one_month rules (preserve historical amounts).
    for (const pastMonthKey of pastMonthKeys) {
      await ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId: rule.categoryId,
        pillar: rule.pillar,
        kind: "one_month",
        amount: rule.amount,
        monthKey: pastMonthKey,
        budgetId: rule.budgetId,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Insert the from-month one_month rule (the deletion itself,
    // or a placeholder if fromAmount is non-zero).
    await ctx.db.insert("finance_budget_rules", {
      userId,
      categoryId: rule.categoryId,
      pillar: rule.pillar,
      kind: "one_month",
      amount: fromAmount,
      monthKey: args.fromMonthKey,
      budgetId: rule.budgetId,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    // Hard-delete the original rule.
    await ctx.db.delete(args.ruleId);
    await bumpWatermark(ctx, rule.userId);
    if (rule.budgetId) await bumpWatermarksForResource(ctx, "budget", rule.budgetId);

    return {
      ok: true,
      detached: true,
      pastPreserved: pastMonthKeys.length,
    };
  },
});
