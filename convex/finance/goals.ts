import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { requireAuth } from "../authHelpers";

const FINANCE_GOAL_TRACKER_TYPE = "finance_goal";
const FINANCE_GOAL_TRACKER_NAME = "Finance Goals";
const DEFAULT_GOAL_UNIT = "€";
const MAX_GOALS = 200;

// Fixed: replaced v.record(v.string(), v.any()) with typed validator
const financeGoalConfigValidator = v.optional(v.object({
  note: v.optional(v.string()),
  color: v.optional(v.string()),
  icon: v.optional(v.string()),
}));

type FinanceGoalRecord = {
  id: Id<"trackerGoals">;
  userId: Id<"users">;
  trackerId: Id<"userTrackers">;
  title: string;
  metricKey: string;
  startValue?: number;
  targetValue: number;
  desiredRate?: number;
  unit?: string;
  startDayKey: string;
  estimatedGoalDayKey?: string;
  active: boolean;
  config?: { note?: string; color?: string; icon?: string; };
  createdAt: number;
  updatedAt: number;
};

function normalizeDayKey(dayKey: string, label = "Fecha"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error(`${label} invalida. Usa YYYY-MM-DD`);
  }
  return dayKey;
}

function normalizeText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} es obligatorio`);
  }
  return trimmed;
}

function normalizeOptionalText(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeConfig(value: unknown): { note?: string; color?: string; icon?: string; } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const result: { note?: string; color?: string; icon?: string; } = {};
  const obj = value as Record<string, unknown>;
  if (typeof obj.note === "string") result.note = obj.note;
  if (typeof obj.color === "string") result.color = obj.color;
  if (typeof obj.icon === "string") result.icon = obj.icon;
  return Object.keys(result).length > 0 ? result : undefined;
}

function toFinanceGoal(doc: Doc<"trackerGoals">): FinanceGoalRecord {
  return {
    id: doc._id,
    userId: doc.userId,
    trackerId: doc.trackerId,
    title: doc.title,
    metricKey: doc.metricKey,
    startValue: doc.startValue,
    targetValue: doc.targetValue,
    desiredRate: doc.desiredRate,
    unit: doc.unit,
    startDayKey: doc.startDayKey,
    estimatedGoalDayKey: doc.estimatedGoalDayKey,
    active: doc.active,
    config: normalizeConfig(doc.config),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function sortGoals(goals: FinanceGoalRecord[]): FinanceGoalRecord[] {
  return [...goals].sort((left, right) => right.createdAt - left.createdAt || right.updatedAt - left.updatedAt);
}

async function ensureGoalTracker(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"userTrackers">> {
  const existing = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", FINANCE_GOAL_TRACKER_TYPE))
    .unique();

  if (existing) {
    return existing;
  }

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type: FINANCE_GOAL_TRACKER_TYPE,
    name: FINANCE_GOAL_TRACKER_NAME,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });

  const tracker = await ctx.db.get(trackerId);
  if (!tracker) {
    throw new Error("No se pudo crear el tracker de objetivos");
  }

  await ctx.db.patch(trackerId, {
    config: { ...tracker.config, initializedAt: now },
  });

  const patchedTracker = await ctx.db.get(trackerId);
  if (!patchedTracker) {
    throw new Error("No se pudo inicializar el tracker de objetivos");
  }

  return patchedTracker;
}

async function requireGoalOwnership(
  ctx: QueryCtx | MutationCtx,
  goalId: Id<"trackerGoals">,
  userId: Id<"users">,
): Promise<Doc<"trackerGoals">> {
  const goal = await ctx.db.get(goalId);
  if (!goal || goal.userId !== userId) {
    throw new Error("Objetivo no encontrado");
  }
  return goal;
}

export const listGoals = query({
  args: {},
  handler: async (ctx): Promise<FinanceGoalRecord[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const goals = await ctx.db
      .query("trackerGoals")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_GOALS);

    return sortGoals(goals.map(toFinanceGoal));
  },
});

export const listActiveGoals = query({
  args: {},
  handler: async (ctx): Promise<FinanceGoalRecord[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const goals = await ctx.db
      .query("trackerGoals")
      .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("active", true))
      .take(MAX_GOALS);

    return sortGoals(goals.map(toFinanceGoal));
  },
});

export const getGoal = query({
  args: {
    goalId: v.id("trackerGoals"),
  },
  handler: async (ctx, args): Promise<FinanceGoalRecord | null> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const goal = await ctx.db.get(args.goalId);
    if (!goal || goal.userId !== userId) return null;

    return toFinanceGoal(goal);
  },
});

export function getGoalProgress(goal: FinanceGoalRecord, currentValue: number): {
  goal: FinanceGoalRecord;
  currentValue: number;
  targetValue: number;
  remainingValue: number;
  percentComplete: number;
  daysRemaining: number;
} {
  const targetValue = goal.targetValue;
  const remainingValue = Math.max(0, targetValue - currentValue);
  const percentComplete = targetValue > 0 ? (currentValue / targetValue) * 100 : 0;

  let daysRemaining = 0;
  if (goal.estimatedGoalDayKey) {
    const goalDate = new Date(`${goal.estimatedGoalDayKey}T00:00:00.000Z`);
    const diffMs = goalDate.getTime() - Date.now();
    daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }

  return {
    goal,
    currentValue,
    targetValue,
    remainingValue,
    percentComplete,
    daysRemaining,
  };
}

export const createGoal = mutation({
  args: {
    title: v.string(),
    metricKey: v.string(),
    targetValue: v.number(),
    startValue: v.optional(v.number()),
    desiredRate: v.optional(v.number()),
    unit: v.optional(v.string()),
    startDayKey: v.string(),
    estimatedGoalDayKey: v.optional(v.string()),
    config: financeGoalConfigValidator,
  },
  handler: async (ctx, args): Promise<Id<"trackerGoals">> => {
    const userId = await requireAuth(ctx);
    const tracker = await ensureGoalTracker(ctx, userId);

    if (!(args.targetValue > 0)) {
      throw new Error("El objetivo debe ser mayor que cero");
    }

    const title = normalizeText(args.title, "El titulo");
    const metricKey = normalizeText(args.metricKey, "El tipo de objetivo");
    const startDayKey = normalizeDayKey(args.startDayKey, "La fecha de inicio");
    const estimatedGoalDayKey = args.estimatedGoalDayKey
      ? normalizeDayKey(args.estimatedGoalDayKey, "La fecha objetivo")
      : undefined;

    const now = Date.now();
    return await ctx.db.insert("trackerGoals", {
      userId,
      trackerId: tracker._id,
      title,
      metricKey,
      startValue: args.startValue,
      targetValue: args.targetValue,
      desiredRate: args.desiredRate,
      unit: normalizeOptionalText(args.unit) ?? DEFAULT_GOAL_UNIT,
      startDayKey,
      ...(estimatedGoalDayKey ? { estimatedGoalDayKey } : {}),
      active: true,
      config: normalizeConfig(args.config),
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateGoal = mutation({
  args: {
    goalId: v.id("trackerGoals"),
    title: v.optional(v.string()),
    targetValue: v.optional(v.number()),
    startValue: v.optional(v.number()),
    desiredRate: v.optional(v.number()),
    unit: v.optional(v.string()),
    estimatedGoalDayKey: v.optional(v.string()),
    config: financeGoalConfigValidator,
    active: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    await requireGoalOwnership(ctx, args.goalId, userId);

    const updates: Record<string, unknown> = { updatedAt: Date.now() };

    if (args.title !== undefined) {
      updates.title = normalizeText(args.title, "El titulo");
    }
    if (args.targetValue !== undefined) {
      if (!(args.targetValue > 0)) {
        throw new Error("El objetivo debe ser mayor que cero");
      }
      updates.targetValue = args.targetValue;
    }
    if (args.startValue !== undefined) updates.startValue = args.startValue;
    if (args.desiredRate !== undefined) updates.desiredRate = args.desiredRate;
    if (args.unit !== undefined) {
      updates.unit = normalizeOptionalText(args.unit) ?? DEFAULT_GOAL_UNIT;
    }
    if (args.estimatedGoalDayKey !== undefined) {
      updates.estimatedGoalDayKey = normalizeDayKey(args.estimatedGoalDayKey, "La fecha objetivo");
    }
    if (args.config !== undefined) updates.config = normalizeConfig(args.config);
    if (args.active !== undefined) updates.active = args.active;

    await ctx.db.patch(args.goalId, updates);
  },
});

export const deleteGoal = mutation({
  args: {
    goalId: v.id("trackerGoals"),
  },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    await requireGoalOwnership(ctx, args.goalId, userId);

    await ctx.db.patch(args.goalId, {
      active: false,
      updatedAt: Date.now(),
    });
  },
});

export const hardDeleteGoal = mutation({
  args: {
    goalId: v.id("trackerGoals"),
  },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    await requireGoalOwnership(ctx, args.goalId, userId);

    await ctx.db.delete(args.goalId);
  },
});
