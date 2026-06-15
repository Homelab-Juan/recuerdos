// ── Budget rules CRUD ──────────────────────────────────────────────────────
//
// The execution layer linking a Category to a Pillar with a specific
// kind (fixed monthly rule, dynamic goal, or a one-month punctual
// budget). This is the API the UI uses to create the new entries
// the engine reads from.
//
// Validation rules per kind:
//   - kind: "fixed"      → requires amount > 0 and a frequency.
//   - kind: "goal"       → requires goalId; amount + frequency must be empty.
//   - kind: "one_month"  → requires amount > 0; frequency + goalId must
//                          be empty; the rule is anchored to a single
//                          monthKey (defaults to the create-time month).
//
// Idempotency: per (userId, categoryId, pillar, kind) at most one
// active rule. Re-creating the same shape returns the existing id.

import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAuth } from "../authHelpers";
import { toDayKey } from "../shared/dateUtils";
import {
  getUserGroupIds,
  normalizeScopeArgs,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";
import {
  financePillarValidator,
  recurringFrequencyValidator,
} from "./validators";
import {
  collectSharedDocs,
  loadSharedFinanceSnapshots,
} from "./sharedVisibility";
import { assertUserCanWrite } from "./transactionHelpers";

const MAX_SCOPED_QUERY_ROWS = 300;

const PILLAR_KIND_COMBOS: Record<string, ReadonlyArray<"fixed" | "goal" | "one_month">> = {
  income: ["fixed", "one_month"],
  expense: ["fixed", "one_month"],
  savings: ["fixed", "goal"],
  investment: ["fixed", "goal"],
};

const RECURRING_FREQUENCY_SET = new Set([
  "daily",
  "weekly",
  "semiMonthly",
  "monthly",
  "intervalMonths",
  "yearly",
  "intervalYears",
]);

function currentMonthKey(): string {
  // dayKey is "YYYY-MM-DD" UTC; the monthKey is the first 7 chars.
  return toDayKey(new Date()).slice(0, 7);
}

// ── Helpers ────────────────────────────────────────────────────────────────

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireOwnedCategory(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) {
    throw new Error("Categoría no encontrada");
  }
  assertUserHasAccess(category, userId, userGroupIds);
  return category;
}

async function requireOwnedGoal(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  goalId: Id<"finance_goals">,
): Promise<Doc<"finance_goals">> {
  const goal = await ctx.db.get(goalId);
  if (!goal || goal.isDeleted) {
    throw new Error("Meta no encontrada");
  }
  assertUserHasAccess(goal, userId, userGroupIds);
  return goal;
}

function validateKindShape(
  kind: "fixed" | "goal" | "one_month",
  amount: number | undefined,
  frequency: string | undefined,
  goalId: Id<"finance_goals"> | undefined,
): void {
  if (kind === "fixed") {
    if (amount === undefined || !(amount > 0)) {
      throw new Error("Importe inválido");
    }
    if (!frequency || !RECURRING_FREQUENCY_SET.has(frequency)) {
      throw new Error("Frecuencia inválida");
    }
    if (goalId) {
      throw new Error("Una regla fija no puede tener goalId");
    }
  } else if (kind === "goal") {
    if (!goalId) {
      throw new Error("Las reglas-meta requieren goalId");
    }
    if (amount !== undefined) {
      throw new Error("Una regla-meta no admite amount");
    }
    if (frequency !== undefined) {
      throw new Error("Una regla-meta no admite frequency");
    }
  } else {
    // one_month
    if (amount === undefined || !(amount > 0)) {
      throw new Error("Importe inválido");
    }
    if (frequency !== undefined) {
      throw new Error("Una regla puntual no admite frequency");
    }
    if (goalId) {
      throw new Error("Una regla puntual no admite goalId");
    }
  }
}

// ── Create ─────────────────────────────────────────────────────────────────

export const createBudgetRule = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    pillar: financePillarValidator,
    kind: v.union(
      v.literal("fixed"),
      v.literal("goal"),
      v.literal("one_month"),
    ),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    goalId: v.optional(v.id("finance_goals")),
    monthKey: v.optional(v.string()),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!PILLAR_KIND_COMBOS[args.pillar]?.includes(args.kind)) {
      throw new Error(`Combinación pilar/tipo inválida: ${args.pillar}/${args.kind}`);
    }
    validateKindShape(args.kind, args.amount, args.frequency, args.goalId);

    // Accept bilateral grants on the category.
    const category = await ctx.db.get(args.categoryId);
    if (!category || category.isDeleted) {
      throw new Error("Categoría no encontrada");
    }
    await assertUserCanWrite(ctx, category, userId, userGroupIds, "category", args.categoryId);
    if (args.kind === "goal" && args.goalId) {
      const goal = await ctx.db.get(args.goalId);
      if (!goal || goal.isDeleted) {
        throw new Error("Meta no encontrada");
      }
      await assertUserCanWrite(ctx, goal, userId, userGroupIds, "category", args.categoryId);
      if (goal.pillar !== args.pillar) {
        throw new Error("La meta no coincide con el pilar");
      }
    }

    // one_month rules are anchored to a specific month. Default to
    // the current month when the caller doesn't supply one.
    const monthKey = args.kind === "one_month"
      ? (args.monthKey ?? currentMonthKey())
      : undefined;

    // Idempotency: if there's already an active rule for this
    // (user, category, pillar, kind), return it.
    const existing = await findActiveRule(
      ctx,
      userId,
      args.categoryId,
      args.pillar,
      args.kind,
    );
    if (existing) return { id: existing._id };

    const now = Date.now();
    const id = await ctx.db.insert("finance_budget_rules", {
      userId,
      groupId: args.groupId,
      categoryId: args.categoryId,
      pillar: args.pillar,
      kind: args.kind,
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
      ...(args.frequency !== undefined ? { frequency: args.frequency } : {}),
      ...(args.goalId !== undefined ? { goalId: args.goalId } : {}),
      ...(monthKey !== undefined ? { monthKey } : {}),
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    return { id };
  },
});

// ── Update ─────────────────────────────────────────────────────────────────

export const updateBudgetRule = mutation({
  args: {
    ruleId: v.id("finance_budget_rules"),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) {
      throw new Error("Regla no encontrada");
    }
    const category = await ctx.db.get(rule.categoryId);
    if (!category || category.isDeleted) {
      throw new Error("Categoría no encontrada");
    }
    await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);

    const nextAmount = args.amount ?? rule.amount;
    const nextFrequency = args.frequency ?? rule.frequency;
    validateKindShape(rule.kind, nextAmount, nextFrequency, rule.goalId);

    await ctx.db.patch(args.ruleId, {
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
      ...(args.frequency !== undefined ? { frequency: args.frequency } : {}),
      ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

// ── Archive ────────────────────────────────────────────────────────────────

export const archiveBudgetRule = mutation({
  args: { ruleId: v.id("finance_budget_rules") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) {
      throw new Error("Regla no encontrada");
    }
    await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);
    await ctx.db.patch(args.ruleId, {
      isDeleted: true,
      isActive: false,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

// ── Queries ────────────────────────────────────────────────────────────────

export const listBudgetRules = query({
  args: {
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
    pillar: v.optional(financePillarValidator),
    categoryId: v.optional(v.id("finance_categories")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const all = await ctx.db.query("finance_budget_rules").take(MAX_SCOPED_QUERY_ROWS);
    const owned = all
      .filter((r) => !r.isDeleted)
      .filter((r) => r.userId === userId || (r.groupId && userGroupIds.includes(r.groupId)))
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .filter((r) => (args.categoryId ? r.categoryId === args.categoryId : true))
      .map((r) => ({
        ruleId: r._id,
        userId: r.userId,
        groupId: r.groupId,
        categoryId: r.categoryId,
        pillar: r.pillar,
        kind: r.kind,
        amount: r.amount,
        frequency: r.frequency,
        goalId: r.goalId,
        monthKey: r.monthKey,
        isActive: r.isActive,
        isShared: false as const,
        ownerId: r.userId,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));

    const scope = { scope: args.scope, groupId: args.groupId };
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, scope);
    const sharedRules = collectSharedDocs(sharedSnapshots, (s) => s.budgetRules);
    const shared = sharedRules
      .filter((r) => !r.isDeleted)
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .filter((r) => (args.categoryId ? r.categoryId === args.categoryId : true))
      .map((r) => ({
        ruleId: r._id,
        userId: r.userId,
        groupId: r.groupId,
        categoryId: r.categoryId,
        pillar: r.pillar,
        kind: r.kind,
        amount: r.amount,
        frequency: r.frequency,
        goalId: r.goalId,
        monthKey: r.monthKey,
        isActive: r.isActive,
        isShared: true as const,
        ownerId: r.userId,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));

    const seen = new Set<string>();
    return [...owned, ...shared].filter((r) => {
      if (seen.has(r.ruleId)) return false;
      seen.add(r.ruleId);
      return true;
    });
  },
});

export const listGoalRulesForUser = query({
  args: {
    pillar: v.optional(financePillarValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const all = await ctx.db.query("finance_budget_rules").take(MAX_SCOPED_QUERY_ROWS);
    return all
      .filter((r) => !r.isDeleted && r.isActive)
      .filter((r) => r.userId === userId)
      .filter((r) => r.kind === "goal")
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .map((r) => ({
        ruleId: r._id,
        categoryId: r.categoryId,
        pillar: r.pillar,
        goalId: r.goalId,
      }));
  },
});

export const getRuleById = query({
  args: { ruleId: v.id("finance_budget_rules") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) return null;
    if (rule.userId !== userId) return null;
    return {
      ruleId: rule._id,
      userId: rule.userId,
      categoryId: rule.categoryId,
      pillar: rule.pillar,
      kind: rule.kind,
      amount: rule.amount,
      frequency: rule.frequency,
      goalId: rule.goalId,
      monthKey: rule.monthKey,
      isActive: rule.isActive,
    };
  },
});

// ── Internal helper ────────────────────────────────────────────────────────

async function findActiveRule(
  ctx: any,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
  pillar: string,
  kind: "fixed" | "goal" | "one_month",
): Promise<Doc<"finance_budget_rules"> | null> {
  const all = await ctx.db
    .query("finance_budget_rules")
    .withIndex("by_user_pillar_active", (q: any) =>
      q.eq("userId", userId).eq("pillar", pillar).eq("isActive", true),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  return (
    all.find(
      (r: Doc<"finance_budget_rules">) =>
        r.categoryId === categoryId && r.kind === kind,
    ) ?? null
  );
}

void normalizeScopeArgs;
void ({} as ScopeArgs);
