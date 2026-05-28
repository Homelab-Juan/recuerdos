import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import { ensureTracker } from "../shared/trackerUtils";
import { toDayKey } from "../shared/dateUtils";
import {
  eventIsWeight,
  getLatestWeightForTracker,
  getUserHealthTrackers,
  estimateGoalDayKey,
  MEDICATION_OPTIONS,
} from "./eventUtils";
import {
  MEASUREMENT_FIELDS,
} from "../shared/constants";

export const listWeightHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 300));
    const { weightTracker } = await getUserHealthTrackers(ctx, userId);
    if (!weightTracker) return [];

    const events = await ctx.db
      .query("health_events")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", weightTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    return events
      .filter((event) => !event.deletedAt && eventIsWeight(event))
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          weight: data.weight as number,
          note: typeof data.note === "string" ? data.note : undefined,
        };
      });
  },
});

export const updateWeightEntry = mutation({
  args: {
    eventId: v.id("health_events"),
    weight: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, weight, note }) => {
    const userId = await requireAuth(ctx);
    if (weight <= 0) throw new Error("El peso debe ser mayor que 0");

    const event = await requireHealthEventOwner(ctx, userId, eventId);
    if (!eventIsWeight(event)) {
      throw new Error("El evento no es de peso");
    }

    const nextData = {
      entryType: "weight" as const,
      weight,
      ...(note?.trim() ? { note: note.trim() } : {}),
    };

    await ctx.db.patch(eventId, {
      data: nextData as any,
      updatedAt: Date.now(),
    });
  },
});

export const saveSetup = mutation({
  args: {
    currentWeight: v.number(),
    goalWeight: v.number(),
    desiredLossRate: v.number(),
    dailyGoalCalories: v.optional(v.union(v.null(), v.number())),
    medication: v.union(
      v.literal("mounjaro"),
      v.literal("ozempic"),
      v.literal("wegovy"),
      v.literal("zepbound"),
      v.literal("semaglutide"),
      v.literal("tirzepatide"),
      v.literal("none"),
    ),
    measurementFields: v.array(v.string()),
    dayKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    if (args.currentWeight <= 0 || args.goalWeight <= 0) {
      throw new Error("Los pesos deben ser mayores que 0");
    }
    if (args.desiredLossRate <= 0) {
      throw new Error("La tasa de pérdida debe ser mayor que 0");
    }
    if (args.dailyGoalCalories !== undefined && args.dailyGoalCalories !== null && Math.round(args.dailyGoalCalories) <= 0) {
      throw new Error("La meta diaria de calorías debe ser mayor que 0");
    }

    const selectedFields = args.measurementFields.filter((field) =>
      (MEASUREMENT_FIELDS as readonly string[]).includes(field),
    );

    const weightTrackerId = await ensureTracker(
      ctx,
      userId,
      "weight",
      "Weight",
      true,
      { unit: "kg" },
    );

    const existingCaloriesTracker = await ctx.db
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "calories"))
      .first();
    const existingCaloriesConfig = (existingCaloriesTracker?.config ?? {}) as Record<string, unknown>;
    const existingDailyGoalCaloriesRaw =
      typeof existingCaloriesConfig.goalDailyCalories === "number"
        ? existingCaloriesConfig.goalDailyCalories
        : typeof existingCaloriesConfig.goalDaily === "number"
          ? existingCaloriesConfig.goalDaily
          : undefined;
    const normalizedDailyGoalCalories =
      args.dailyGoalCalories === null
        ? undefined
        : args.dailyGoalCalories !== undefined
          ? Math.round(args.dailyGoalCalories)
          : typeof existingDailyGoalCaloriesRaw === "number" && existingDailyGoalCaloriesRaw > 0
            ? Math.round(existingDailyGoalCaloriesRaw)
            : undefined;

    const existingStepsTracker = await ctx.db
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();
    const existingStepsConfig = (existingStepsTracker?.config ?? {}) as Record<string, unknown>;
    const existingStepsGoalRaw =
      typeof existingStepsConfig.monthlyGoalDailySteps === "number"
        ? existingStepsConfig.monthlyGoalDailySteps
        : typeof existingStepsConfig.goalDaily === "number"
          ? existingStepsConfig.goalDaily
          : undefined;
    const stepsGoal =
      typeof existingStepsGoalRaw === "number" && existingStepsGoalRaw > 0
        ? Math.round(existingStepsGoalRaw)
        : 10000;

    await ensureTracker(ctx, userId, "steps", "Steps", true, {
      ...existingStepsConfig,
      unit: "steps",
      goalDaily: stepsGoal,
      monthlyGoalDailySteps: stepsGoal,
    });

    await ensureTracker(
      ctx,
      userId,
      "calories",
      "Calories",
      normalizedDailyGoalCalories !== undefined,
      normalizedDailyGoalCalories !== undefined
        ? {
            ...existingCaloriesConfig,
            goalDaily: normalizedDailyGoalCalories,
            goalDailyCalories: normalizedDailyGoalCalories,
          }
        : args.dailyGoalCalories === null
          ? (() => {
              const cleaned = { ...existingCaloriesConfig };
              delete cleaned.goalDaily;
              delete cleaned.goalDailyCalories;
              return cleaned;
            })()
          : existingCaloriesConfig,
    );

    await ensureTracker(
      ctx,
      userId,
      "medication",
      "Medication",
      args.medication !== "none",
      {
        selectedMedication: args.medication,
        intervalDays: 7,
      },
    );

    await ensureTracker(
      ctx,
      userId,
      "measurement",
      "Measurements",
      selectedFields.length > 0,
      {
        fields: selectedFields,
      },
    );

    const startDayKey = args.dayKey ?? toDayKey(new Date());
    const estimatedGoalDayKey = estimateGoalDayKey(
      args.currentWeight,
      args.goalWeight,
      args.desiredLossRate,
      startDayKey,
    );

    const currentGoal = await ctx.db
      .query("trackerGoals")
      .withIndex("by_user_tracker", (q) =>
        q.eq("userId", userId).eq("trackerId", weightTrackerId),
      )
      .filter((q) => q.eq(q.field("active"), true))
      .first();

    const now = Date.now();

    if (currentGoal) {
      const shouldResetStartBaseline =
        typeof currentGoal.startValue !== "number"
        || !Number.isFinite(currentGoal.startValue)
        || Math.abs(currentGoal.targetValue - args.goalWeight) > 0.0001;
      const stableCurrentStartValue =
        typeof currentGoal.startValue === "number" && Number.isFinite(currentGoal.startValue)
          ? currentGoal.startValue
          : args.currentWeight;
      const nextStartValue = shouldResetStartBaseline ? args.currentWeight : stableCurrentStartValue;
      const nextStartDayKey = shouldResetStartBaseline ? startDayKey : currentGoal.startDayKey;
      const nextEstimatedGoalDayKey = estimateGoalDayKey(
        nextStartValue,
        args.goalWeight,
        args.desiredLossRate,
        nextStartDayKey,
      );

      await ctx.db.patch(currentGoal._id, {
        title: "Weight Goal",
        metricKey: "weight",
        startValue: nextStartValue,
        targetValue: args.goalWeight,
        desiredRate: args.desiredLossRate,
        unit: "kg",
        startDayKey: nextStartDayKey,
        estimatedGoalDayKey: nextEstimatedGoalDayKey,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("trackerGoals", {
        userId,
        trackerId: weightTrackerId,
        title: "Weight Goal",
        metricKey: "weight",
        startValue: args.currentWeight,
        targetValue: args.goalWeight,
        desiredRate: args.desiredLossRate,
        unit: "kg",
        startDayKey,
        estimatedGoalDayKey,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    }

    const latestWeightEvent = await getLatestWeightForTracker(ctx, userId, weightTrackerId);
    const latestWeightData = (latestWeightEvent?.data ?? {}) as Record<string, unknown>;
    const latestWeightValue =
      typeof latestWeightData.weight === "number" ? latestWeightData.weight : undefined;
    const shouldInsertWeight =
      latestWeightValue === undefined || Math.abs(latestWeightValue - args.currentWeight) > 0.0001;

    if (shouldInsertWeight) {
      await ctx.db.insert("health_events", {
        userId,
        trackerId: weightTrackerId,
        trackerType: "weight",
        occurredAt: now,
        dayKey: startDayKey,
        data: {
          entryType: "weight",
          weight: args.currentWeight,
        },
        source: "setup",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(weightTrackerId, { lastEventAt: now });
    }
  },
});
