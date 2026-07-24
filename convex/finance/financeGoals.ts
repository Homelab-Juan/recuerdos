// ── finance_goals CRUD ─────────────────────────────────────────────────────
//
// Dynamic goal records for the Savings / Investment pillars. The
// canonical source for "how much is left, by when, pace required".
//
// Public mutations/queries:
//   createGoal / updateGoal / archiveGoal
//   listGoals (with pillar filter, returns enriched rows)
//   getGoalProgress (returns the same shape as the engine's
//     per-rule progress)
//
// Validation:
//   - pillar must be "savings" or "investment"
//   - targetAmount > 0
//   - estimatedGoalDayKey, if present, must be YYYY-MM-DD
//   - userMonthlyPace, if present, must be > 0

import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";
import { ensureDayKey } from "../shared/dateUtils";
import { planMonthlyContribution, type GoalInputs } from "./goalMath";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import {
    collectSharedDocs,
    loadSharedFinanceSnapshots,
} from "./sharedAccess";
import { assertUserCanWrite } from "./transactionHelpers";
import { loadUserVisibleCategoryIds } from "./visibilityLoader";

const MAX_SCOPED_QUERY_ROWS = 300;

const GOAL_PILLARS = ["savings", "investment"] as const;
type GoalPillar = (typeof GOAL_PILLARS)[number];

function normalizeText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} es obligatorio`);
  return trimmed;
}

function assertUserHasAccess(
  record: { userId: Id<"users"> },
  userId: Id<"users">,
): void {
  if (record.userId === userId) return;
  throw new ConvexError({ code: "not_found" });
}

function pillarMatchesAccountType(
  pillar: GoalPillar,
  accountType: string,
): boolean {
  return pillar === accountType;
}

function isRecurringFrequency(value: string): value is
  | "daily"
  | "weekly"
  | "semiMonthly"
  | "monthly"
  | "intervalMonths"
  | "yearly"
  | "intervalYears" {
  return [
    "daily",
    "weekly",
    "semiMonthly",
    "monthly",
    "intervalMonths",
    "yearly",
    "intervalYears",
  ].includes(value);
}

// ── Create ─────────────────────────────────────────────────────────────────

export const createGoal = mutation({
  args: {
    name: v.string(),
    pillar: v.union(v.literal("savings"), v.literal("investment")),
    targetAmount: v.number(),
    startDayKey: v.string(),
    estimatedGoalDayKey: v.optional(v.string()),
    userMonthlyPace: v.optional(v.number()),
    categoryId: v.optional(v.id("finance_categories")),
      },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!(args.targetAmount > 0)) {
      throw new Error("El objetivo debe ser mayor que cero");
    }
    const name = normalizeText(args.name, "El nombre");
    const startDayKey = ensureDayKey(args.startDayKey);
    const estimatedGoalDayKey = args.estimatedGoalDayKey
      ? ensureDayKey(args.estimatedGoalDayKey)
      : undefined;
    if (
      args.userMonthlyPace !== undefined &&
      !(args.userMonthlyPace > 0)
    ) {
      throw new Error("El ritmo mensual debe ser mayor que cero");
    }

    // Accept bilateral grants on the linked category.
    if (args.categoryId) {
      const category = await ctx.db.get(args.categoryId);
      if (!category) {
        throw new Error("Categoría no encontrada");
      }
      await assertUserCanWrite(ctx, category, userId, "category", args.categoryId);
    }

    const now = Date.now();
    const id = await ctx.db.insert("finance_goals", {
      userId,
      name,
      pillar: args.pillar,
      ...(args.categoryId ? { categoryId: args.categoryId } : {}),
      targetAmount: args.targetAmount,
      startDayKey,
      ...(estimatedGoalDayKey ? { estimatedGoalDayKey } : {}),
      ...(args.userMonthlyPace ? { userMonthlyPace: args.userMonthlyPace } : {}),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await bumpWatermark(ctx, userId);
    if (args.categoryId) await bumpWatermarksForResource(ctx, "category", args.categoryId);
    return { id };
  },
});

// ── Update ─────────────────────────────────────────────────────────────────

export const updateGoal = mutation({
  args: {
    goalId: v.id("finance_goals"),
    name: v.optional(v.string()),
    targetAmount: v.optional(v.number()),
    estimatedGoalDayKey: v.optional(v.union(v.string(), v.null())),
    userMonthlyPace: v.optional(v.union(v.number(), v.null())),
    categoryId: v.optional(v.union(v.id("finance_categories"), v.null())),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const goal = await ctx.db.get(args.goalId);
    if (!goal) {
      throw new Error("Meta no encontrada");
    }
    if (goal.userId === userId) {
      // owner
    } else if (goal.categoryId) {
      await assertUserCanWrite(ctx, goal, userId, "category", goal.categoryId);
    } else {
      throw new Error("Meta no encontrada");
    }

    if (args.targetAmount !== undefined && !(args.targetAmount > 0)) {
      throw new Error("El objetivo debe ser mayor que cero");
    }
    if (
      args.userMonthlyPace !== undefined &&
      args.userMonthlyPace !== null &&
      !(args.userMonthlyPace > 0)
    ) {
      throw new Error("El ritmo mensual debe ser mayor que cero");
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.name !== undefined) patch.name = normalizeText(args.name, "El nombre");
    if (args.targetAmount !== undefined) patch.targetAmount = args.targetAmount;
    if (args.estimatedGoalDayKey !== undefined) {
      patch.estimatedGoalDayKey =
        args.estimatedGoalDayKey === null
          ? undefined
          : ensureDayKey(args.estimatedGoalDayKey);
    }
    if (args.userMonthlyPace !== undefined) {
      patch.userMonthlyPace =
        args.userMonthlyPace === null ? undefined : args.userMonthlyPace;
    }
    if (args.categoryId !== undefined) {
      patch.categoryId = args.categoryId === null ? undefined : args.categoryId;
    }
    if (args.isActive !== undefined) patch.isActive = args.isActive;

    await ctx.db.patch(args.goalId, patch);
    await bumpWatermark(ctx, goal.userId);
    const updatedCatId = args.categoryId === null ? undefined : (args.categoryId ?? goal.categoryId);
    if (updatedCatId) await bumpWatermarksForResource(ctx, "category", updatedCatId);
    return { ok: true };
  },
});

// ── Archive ────────────────────────────────────────────────────────────────

export const archiveGoal = mutation({
  args: { goalId: v.id("finance_goals") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const goal = await ctx.db.get(args.goalId);
    if (!goal) {
      throw new Error("Meta no encontrada");
    }
    if (goal.userId === userId) {
      // owner
    } else if (goal.categoryId) {
      await assertUserCanWrite(ctx, goal, userId, "category", goal.categoryId);
    } else {
      throw new Error("Meta no encontrada");
    }
    await ctx.db.patch(args.goalId, {
      isActive: false,
      updatedAt: Date.now(),
    });
    await bumpWatermark(ctx, goal.userId);
    if (goal.categoryId) await bumpWatermarksForResource(ctx, "category", goal.categoryId);
    return { ok: true };
  },
});

// ── List ───────────────────────────────────────────────────────────────────

export const listGoals = query({
  args: {
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
        pillar: v.optional(v.union(v.literal("savings"), v.literal("investment"))),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const scope: ScopeArgs = { scope: args.scope };
    const visibleCategoryIds = await loadUserVisibleCategoryIds(ctx, userId);
    const visibleCategorySet = new Set(visibleCategoryIds);
    const [all, sharedSnapshots] = await Promise.all([
      ctx.db.query("finance_goals").take(MAX_SCOPED_QUERY_ROWS),
      // The snapshot's `goals` field is populated by
      // `loadSharedFinanceSnapshots` but no read code
      // consumed it before this PR. The grantee side
      // surfaces goals the owner created and linked to a
      // shared account's category.
      loadSharedFinanceSnapshots(ctx, userId, scope),
    ]);
    const sharedGoalsRaw = collectSharedDocs(sharedSnapshots, (s) => s.goals);
    const sharedGoalsById = new Map(sharedGoalsRaw.map((g) => [g._id, g]));
    const goals = all.filter(
      (g) =>
        (g.userId === userId ||
            (g.categoryId !== undefined && visibleCategorySet.has(g.categoryId)) ||
          // Goals already in the shared snapshot surface
          // even when their userId/visible-category check
          // fails (e.g. owner in a different group from
          // the goal). Dedupe at the end.
          sharedGoalsById.has(g._id)),
    );

    // Compute the realized for each goal from the user's transactions
    // (signed sum of goalAllocations.amount where the rule points to
    // this goal). This is the same math the engine uses; for the
    // list endpoint we recompute on the fly.
    const today = new Date();
    const enriched = goals
      .filter((g) => (args.pillar ? g.pillar === args.pillar : true))
      .map((goal) => {
        const isShared = sharedGoalsById.has(goal._id);
        const inputs: GoalInputs = {
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          ...(goal.estimatedGoalDayKey
            ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
            : {}),
          ...(goal.userMonthlyPace ? { userMonthlyPace: goal.userMonthlyPace } : {}),
        };
        const placeholder = planMonthlyContribution(inputs, 0, today);
        return {
          goalId: goal._id,
          userId: goal.userId,
          name: goal.name,
          pillar: goal.pillar,
          categoryId: goal.categoryId,
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          estimatedGoalDayKey: goal.estimatedGoalDayKey,
          userMonthlyPace: goal.userMonthlyPace,
          isActive: goal.isActive,
          // Realized is computed separately by `listGoalsWithProgress`.
          currentValue: 0,
          remainingValue: goal.targetAmount,
          percentComplete: 0,
          plannedMonthly: placeholder.plannedMonthly,
          monthsUntilTarget: placeholder.monthsLeft,
          goalStatus: placeholder.status,
          // Mark shared goals so the UI can attribute them
          // to the owner and present them as "borrowed"
          // (mirrors the listGoalsWithProgress shape).
          ...(isShared ? { isShared: true as const, ownerId: goal.userId } : {}),
        };
      });

    return enriched;
  },
});

export const listGoalsWithProgress = query({
  args: {
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
        pillar: v.optional(v.union(v.literal("savings"), v.literal("investment"))),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const scope: ScopeArgs = { scope: args.scope };
    const all = await ctx.db.query("finance_goals").take(MAX_SCOPED_QUERY_ROWS);
    const goals = all.filter(
      (g) =>
        g.userId === userId,
    );

    // Realized per goal: signed sum of goalAllocations.amount on
    // transactions where one of the rule entries points to this goal.
    const rules = await ctx.db.query("finance_budget_rules").take(MAX_SCOPED_QUERY_ROWS);
    const ruleIdToGoalId = new Map<Id<"finance_budget_rules">, Id<"finance_goals">>();
    for (const r of rules) {
      if (!r.isActive || r.kind !== "goal" || !r.goalId) continue;
      if (r.userId !== userId) continue;
      ruleIdToGoalId.set(r._id, r.goalId);
    }
    const txList = await ctx.db
      .query("finance_transactions")
      .take(MAX_SCOPED_QUERY_ROWS);
    const realizedByGoal = new Map<Id<"finance_goals">, number>();
    for (const tx of txList) {
      if (!tx.goalAllocations) continue;
      for (const alloc of tx.goalAllocations) {
        const goalId = ruleIdToGoalId.get(alloc.ruleId);
        if (!goalId) continue;
        realizedByGoal.set(goalId, (realizedByGoal.get(goalId) ?? 0) + alloc.amount);
      }
    }

    // Merge shared goals/rules/transactions so the grantee can see
    // realized values for the owner's goals too.
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, scope);
    const sharedGoals = collectSharedDocs(sharedSnapshots, (s) => s.goals);
    const sharedRules = collectSharedDocs(sharedSnapshots, (s) => s.budgetRules);
    const sharedTransactions = collectSharedDocs(sharedSnapshots, (s) => s.transactions);
    const sharedRuleIdToGoalId = new Map<Id<"finance_budget_rules">, Id<"finance_goals">>();
    for (const r of sharedRules) {
      if (!r.isActive || r.kind !== "goal" || !r.goalId) continue;
      sharedRuleIdToGoalId.set(r._id, r.goalId);
    }
    for (const tx of sharedTransactions) {
      if (!tx.goalAllocations) continue;
      for (const alloc of tx.goalAllocations) {
        const goalId = sharedRuleIdToGoalId.get(alloc.ruleId);
        if (!goalId) continue;
        realizedByGoal.set(goalId, (realizedByGoal.get(goalId) ?? 0) + alloc.amount);
      }
    }

    const today = new Date();
    const owned = goals
      .filter((g) => (args.pillar ? g.pillar === args.pillar : true))
      .map((goal) => {
        const saved = realizedByGoal.get(goal._id) ?? 0;
        const inputs: GoalInputs = {
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          ...(goal.estimatedGoalDayKey
            ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
            : {}),
          ...(goal.userMonthlyPace ? { userMonthlyPace: goal.userMonthlyPace } : {}),
        };
        const computation = planMonthlyContribution(inputs, saved, today);
        return {
          goalId: goal._id,
          userId: goal.userId,
          name: goal.name,
          pillar: goal.pillar,
          categoryId: goal.categoryId,
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          estimatedGoalDayKey: goal.estimatedGoalDayKey,
          userMonthlyPace: goal.userMonthlyPace,
          isActive: goal.isActive,
          currentValue: saved,
          remainingValue: computation.remaining,
          percentComplete: computation.percentComplete,
          plannedMonthly: computation.plannedMonthly,
          monthsUntilTarget: computation.monthsLeft,
          goalStatus: computation.status,
          isShared: false as const,
          ownerId: goal.userId,
        };
      });

    const shared = sharedGoals
      .filter((g) => (args.pillar ? g.pillar === args.pillar : true))
      .map((goal) => {
        const saved = realizedByGoal.get(goal._id) ?? 0;
        const inputs: GoalInputs = {
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          ...(goal.estimatedGoalDayKey
            ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
            : {}),
          ...(goal.userMonthlyPace ? { userMonthlyPace: goal.userMonthlyPace } : {}),
        };
        const computation = planMonthlyContribution(inputs, saved, today);
        return {
          goalId: goal._id,
          userId: goal.userId,
          name: goal.name,
          pillar: goal.pillar,
          categoryId: goal.categoryId,
          targetAmount: goal.targetAmount,
          startDayKey: goal.startDayKey,
          estimatedGoalDayKey: goal.estimatedGoalDayKey,
          userMonthlyPace: goal.userMonthlyPace,
          isActive: goal.isActive,
          currentValue: saved,
          remainingValue: computation.remaining,
          percentComplete: computation.percentComplete,
          plannedMonthly: computation.plannedMonthly,
          monthsUntilTarget: computation.monthsLeft,
          goalStatus: computation.status,
          isShared: true as const,
          ownerId: goal.userId,
        };
      });

    const seen = new Set<string>();
    return [...owned, ...shared].filter((g) => {
      if (seen.has(g.goalId)) return false;
      seen.add(g.goalId);
      return true;
    });
  },
});

export const getGoal = query({
  args: { goalId: v.id("finance_goals") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;
        const goal = await ctx.db.get(args.goalId);
    if (!goal) return null;
    if (goal.userId === userId) {
      // owner
    } else if (goal.categoryId) {
      try {
        await assertUserCanWrite(ctx, goal, userId, "category", goal.categoryId);
      } catch {
        return null;
      }
    } else {
      return null;
    }
    return {
      goalId: goal._id,
      name: goal.name,
      pillar: goal.pillar,
      categoryId: goal.categoryId,
      targetAmount: goal.targetAmount,
      startDayKey: goal.startDayKey,
      estimatedGoalDayKey: goal.estimatedGoalDayKey,
      userMonthlyPace: goal.userMonthlyPace,
      isActive: goal.isActive,
    };
  },
});

// Reserved symbols kept for future shared-scope integration.
void pillarMatchesAccountType;
void isRecurringFrequency;
void normalizeScopeArgs;
