import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  getTrackersByType,
  getLatestWeightForTracker,
  getLatestStepsForTracker,
  coerceMedication,
  readAnyInjectionPayload,
  readAnySideEffects,
  estimateGoalDayKey,
  type MedicationOption,
} from "./eventUtils";
import {
  dayDiff,
  addDays,
  getMonthBounds,
  getWeekStartDayKey,
  parseDayKey,
} from "../shared/dateUtils";
import {
  readHealthMeasurementPayload,
} from "./eventUtils";
import {
  MAX_TRACKER_EVENT_ROWS,
  MEDICATION_OPTIONS,
  SIDE_EFFECT_OPTIONS,
  MEASUREMENT_FIELDS,
} from "../shared/constants";
import {
  resolveMonthlyGoal,
  normalizeLegacyStepsConfig,
} from "../shared/monthlyGoalResolver";

function monthKeyFromDayKey(dayKey: string): string {
  return dayKey.substring(0, 7);
}

export const getSetupState = query({
  args: {
    monthKey: v.optional(v.string()),
  },
  handler: async (ctx, { monthKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        isConfigured: false,
        currentWeight: undefined,
        currentSteps: undefined,
        goalForMonth: undefined,
        defaultDailyGoalSteps: undefined,
        dailyGoalCalories: undefined,
        goalWeight: undefined,
        desiredLossRate: 0.5,
        medication: "none" as MedicationOption,
        measurementFields: [] as string[],
      };
    }

    const trackers = await getTrackersByType(ctx, userId);
    const weightTracker = trackers.weight;
    const stepsTracker = trackers.steps;
    const caloriesTracker = trackers.calories;
    const medicationTracker = trackers.medication;
    const measurementTracker = trackers.measurement;

    const activeWeightGoal = weightTracker
      ? await ctx.db
          .query("trackerGoals")
          .withIndex("by_user_tracker", (q) =>
            q.eq("userId", userId).eq("trackerId", weightTracker._id),
          )
          .filter((q) => q.eq(q.field("active"), true))
          .first()
      : null;

    const latestWeightEvent =
      weightTracker !== null
        ? await getLatestWeightForTracker(ctx, userId, weightTracker._id)
        : null;

    const latestWeightData = (latestWeightEvent?.data ?? {}) as Record<string, unknown>;
    const currentWeight =
      typeof latestWeightData.weight === "number"
        ? latestWeightData.weight
        : activeWeightGoal?.startValue;

    const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
    const selectedMedication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";

    const measurementConfig = (measurementTracker?.config ?? {}) as Record<string, unknown>;
    const selectedFieldsRaw = Array.isArray(measurementConfig.fields)
      ? measurementConfig.fields
      : [];
    const measurementFields = selectedFieldsRaw.filter(
      (item): item is string => typeof item === "string",
    );

    const latestStepsEvent =
      stepsTracker !== null ? await getLatestStepsForTracker(ctx, userId, stepsTracker._id) : null;
    const latestStepsData = (latestStepsEvent?.data ?? {}) as Record<string, unknown>;
    const currentSteps =
      typeof latestStepsData.steps === "number" ? Math.round(latestStepsData.steps) : undefined;

    const rawStepsConfig = (stepsTracker?.config ?? {}) as Record<string, unknown>;
    const stepsConfig = normalizeLegacyStepsConfig(rawStepsConfig);
    const goalForMonth = monthKey
      ? resolveMonthlyGoal(stepsConfig, monthKey)
      : undefined;

    const caloriesConfig = (caloriesTracker?.config ?? {}) as Record<string, unknown>;
    const dailyGoalCaloriesRaw =
      typeof caloriesConfig.goalDailyCalories === "number"
        ? caloriesConfig.goalDailyCalories
        : typeof caloriesConfig.goalDaily === "number"
          ? caloriesConfig.goalDaily
          : undefined;
    const dailyGoalCalories =
      typeof dailyGoalCaloriesRaw === "number" && dailyGoalCaloriesRaw > 0
        ? Math.round(dailyGoalCaloriesRaw)
        : undefined;

    return {
      isConfigured: Boolean(weightTracker && activeWeightGoal),
      currentWeight,
      currentSteps,
      goalForMonth,
      defaultDailyGoalSteps: stepsConfig.defaultDailyGoalSteps,
      dailyGoalCalories,
      goalWeight: activeWeightGoal?.targetValue,
      desiredLossRate: activeWeightGoal?.desiredRate ?? 0.5,
      medication: selectedMedication,
      measurementFields,
    };
  },
});

export const getDashboard = query({
  args: {
    dayKey: v.string(),
    historyDays: v.optional(v.number()),
  },
  handler: async (ctx, { dayKey, historyDays }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        setupReady: false,
        currentWeight: undefined,
        currentSteps: undefined,
        dailyGoalCalories: undefined,
        todaySteps: 0,
        todayCalories: 0,
        monthlyGoalDailySteps: undefined,
        weeklyGoalCalories: undefined,
        remainingCaloriesToday: undefined,
        remainingCaloriesWeek: undefined,
        remainingWeekDays: undefined,
        currentAverageDailySteps: undefined,
        totalStepsSoFar: 0,
        targetTotalSteps: undefined,
        remainingSteps: undefined,
        remainingDays: undefined,
        requiredDailySteps: undefined,
        daysInMonth: undefined,
        daysPassed: undefined,
        goalWeight: undefined,
        progressPct: undefined,
        differenceFromGoal: undefined,
        estimatedGoalDayKey: undefined,
        desiredLossRate: undefined,
        medication: "none",
        nextInjectionInDays: undefined,
        latestInjection: null,
        latestSideEffects: null,
        weightHistory: [],
        stepsHistory: [],
        latestEntries: [],
      };
    }

    const trackers = await getTrackersByType(ctx, userId);
    const weightTracker = trackers.weight;
    const stepsTracker = trackers.steps;
    const caloriesTracker = trackers.calories;
    const medicationTracker = trackers.medication;

    const activeGoal =
      weightTracker !== null
        ? await ctx.db
            .query("trackerGoals")
            .withIndex("by_user_tracker", (q) =>
              q.eq("userId", userId).eq("trackerId", weightTracker._id),
            )
            .filter((q) => q.eq(q.field("active"), true))
            .first()
        : null;

    const daysWindow = Math.max(7, historyDays ?? 30);
    const startDayKey = addDays(dayKey, -daysWindow + 1);

    const weightEvents =
      weightTracker === null
        ? []
        : await ctx.db
            .query("health_events")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", weightTracker._id)
                .gte("dayKey", startDayKey)
                .lte("dayKey", dayKey),
            )
            .take(MAX_TRACKER_EVENT_ROWS);

    const weightPointsMap = new Map<string, { occurredAt: number; weight: number }>();
    for (const event of weightEvents) {
      if (event.deletedAt) continue;
      const data = event.data as Record<string, unknown>;
      if (data.entryType !== "weight" || typeof data.weight !== "number") continue;
      const prev = weightPointsMap.get(event.dayKey);
      if (!prev || prev.occurredAt < event.occurredAt) {
        weightPointsMap.set(event.dayKey, {
          occurredAt: event.occurredAt,
          weight: data.weight,
        });
      }
    }

    const weightHistory = Array.from(weightPointsMap.entries())
      .map(([key, value]) => ({ dayKey: key, weight: value.weight }))
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

    const stepsEvents =
      stepsTracker === null
        ? []
        : await ctx.db
            .query("health_events")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", stepsTracker._id)
                .gte("dayKey", startDayKey)
                .lte("dayKey", dayKey),
            )
            .take(MAX_TRACKER_EVENT_ROWS);

    const stepsPointsMap = new Map<string, { occurredAt: number; steps: number }>();
    for (const event of stepsEvents) {
      if (event.deletedAt) continue;
      const data = event.data as Record<string, unknown>;
      if (data.entryType !== "steps" || typeof data.steps !== "number") continue;
      const prev = stepsPointsMap.get(event.dayKey);
      if (!prev || prev.occurredAt < event.occurredAt) {
        stepsPointsMap.set(event.dayKey, {
          occurredAt: event.occurredAt,
          steps: Math.round(data.steps),
        });
      }
    }

    const stepsHistory = Array.from(stepsPointsMap.entries())
      .map(([key, value]) => ({ dayKey: key, steps: value.steps }))
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

    const currentSteps =
      stepsHistory.length > 0 ? stepsHistory[stepsHistory.length - 1].steps : undefined;

    const currentWeight =
      weightHistory.length > 0
        ? weightHistory[weightHistory.length - 1].weight
        : activeGoal?.startValue;

    const goalWeight = activeGoal?.targetValue;
    const earliestHistoryWeight = weightHistory.length > 0 ? weightHistory[0].weight : undefined;
    const startWeightCandidates = [activeGoal?.startValue, earliestHistoryWeight].filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value),
    );
    const startWeight =
      startWeightCandidates.length > 0
        ? startWeightCandidates.reduce((max, value) => (value > max ? value : max))
        : undefined;
    const desiredLossRate = activeGoal?.desiredRate;

    const differenceFromGoal =
      currentWeight !== undefined && goalWeight !== undefined
        ? currentWeight - goalWeight
        : undefined;

    const progressPct =
      currentWeight !== undefined &&
      goalWeight !== undefined &&
      startWeight !== undefined &&
      startWeight > goalWeight
        ? Math.max(
            0,
            Math.min(100, ((startWeight - currentWeight) / (startWeight - goalWeight)) * 100),
          )
        : undefined;

    const estimatedGoalDayKey =
      currentWeight !== undefined && goalWeight !== undefined && desiredLossRate !== undefined
        ? estimateGoalDayKey(currentWeight, goalWeight, desiredLossRate, dayKey)
        : activeGoal?.estimatedGoalDayKey;

    const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
    const medication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";
    const hasMedicationTracking =
      medication !== "none" && medicationTracker !== null && medicationTracker.enabled !== false;
    const intervalDays =
      typeof medicationConfig.intervalDays === "number" && medicationConfig.intervalDays > 0
        ? medicationConfig.intervalDays
        : 7;

    const medicationEvents =
      medicationTracker === null || !hasMedicationTracking
        ? []
        : await ctx.db
            .query("health_events")
            .withIndex("by_user_tracker_time", (q) =>
              q.eq("userId", userId).eq("trackerId", medicationTracker._id),
            )
            .order("desc")
            .take(90);

    const rawStepsConfig = (stepsTracker?.config ?? {}) as Record<string, unknown>;
    const stepsConfig = normalizeLegacyStepsConfig(rawStepsConfig);
    const monthlyGoalDailySteps = resolveMonthlyGoal(stepsConfig, monthKeyFromDayKey(dayKey));

    const caloriesConfig = (caloriesTracker?.config ?? {}) as Record<string, unknown>;
    const dailyGoalCaloriesRaw =
      typeof caloriesConfig.goalDailyCalories === "number"
        ? caloriesConfig.goalDailyCalories
        : typeof caloriesConfig.goalDaily === "number"
          ? caloriesConfig.goalDaily
          : undefined;
    const dailyGoalCalories =
      typeof dailyGoalCaloriesRaw === "number" && dailyGoalCaloriesRaw > 0
        ? Math.round(dailyGoalCaloriesRaw)
        : undefined;

    const { monthStartDayKey, monthEndDayKey, daysInMonth, daysPassed } = getMonthBounds(dayKey);
    const monthStepsEvents =
      stepsTracker === null
        ? []
        : await ctx.db
            .query("health_events")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", stepsTracker._id)
                .gte("dayKey", monthStartDayKey)
                .lte("dayKey", monthEndDayKey),
            )
            .take(MAX_TRACKER_EVENT_ROWS);

    const monthByDay = new Map<string, { occurredAt: number; steps: number }>();
    for (const event of monthStepsEvents) {
      if (event.deletedAt) continue;
      const data = event.data as Record<string, unknown>;
      if (data.entryType !== "steps" || typeof data.steps !== "number") continue;
      const prev = monthByDay.get(event.dayKey);
      if (!prev || prev.occurredAt < event.occurredAt) {
        monthByDay.set(event.dayKey, {
          occurredAt: event.occurredAt,
          steps: Math.round(data.steps),
        });
      }
    }

    const totalStepsSoFar = Array.from(monthByDay.entries())
      .filter(([loggedDay]) => loggedDay <= dayKey)
      .reduce((sum, [, value]) => sum + value.steps, 0);
    const todaySteps = monthByDay.get(dayKey)?.steps ?? 0;
    const currentAverageDailySteps = totalStepsSoFar / daysPassed;
    const targetTotalSteps =
      monthlyGoalDailySteps !== undefined ? monthlyGoalDailySteps * daysInMonth : undefined;
    const remainingSteps =
      targetTotalSteps !== undefined ? Math.max(0, targetTotalSteps - totalStepsSoFar) : undefined;
    const remainingDays = Math.max(1, daysInMonth - daysPassed + 1);
    const requiredDailySteps =
      targetTotalSteps === undefined
        ? undefined
        : Math.max(0, (targetTotalSteps - totalStepsSoFar) / remainingDays);

    const weekStartDayKey = getWeekStartDayKey(dayKey);
    const caloriesEvents =
      caloriesTracker === null
        ? []
        : await ctx.db
            .query("health_events")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", caloriesTracker._id)
                .gte("dayKey", weekStartDayKey)
                .lte("dayKey", dayKey),
            )
            .take(MAX_TRACKER_EVENT_ROWS);

    const caloriesPointsMap = new Map<string, { occurredAt: number; calories: number }>();
    for (const event of caloriesEvents) {
      if (event.deletedAt) continue;
      const data = event.data as Record<string, unknown>;
      if (data.entryType !== "calories" || typeof data.calories !== "number") continue;
      const prev = caloriesPointsMap.get(event.dayKey);
      if (!prev || prev.occurredAt < event.occurredAt) {
        caloriesPointsMap.set(event.dayKey, {
          occurredAt: event.occurredAt,
          calories: Math.round(data.calories),
        });
      }
    }

    const todayCalories = caloriesPointsMap.get(dayKey)?.calories ?? 0;
    const weeklyCaloriesConsumed = Array.from(caloriesPointsMap.entries())
      .filter(([loggedDay]) => loggedDay <= dayKey)
      .reduce((sum, [, value]) => sum + value.calories, 0);
    const weeklyGoalCalories =
      dailyGoalCalories !== undefined ? dailyGoalCalories * 7 : undefined;
    const weekOffset = (parseDayKey(dayKey).getUTCDay() + 6) % 7;
    const remainingWeekDays = Math.max(1, 7 - weekOffset);
    const remainingCaloriesToday =
      dailyGoalCalories !== undefined ? Math.max(0, dailyGoalCalories - todayCalories) : undefined;
    const remainingCaloriesWeek =
      weeklyGoalCalories !== undefined
        ? Math.max(0, weeklyGoalCalories - weeklyCaloriesConsumed)
        : undefined;

    const latestInjection = medicationEvents.find((event) => {
      if (event.deletedAt) return false;
      const data = event.data as Record<string, unknown>;
      return readAnyInjectionPayload(data) !== null;
    }) ?? null;

    const latestSideEffects = medicationEvents.find((event) => {
      if (event.deletedAt) return false;
      const data = event.data as Record<string, unknown>;
      return readAnySideEffects(data).length > 0;
    }) ?? null;

    const nextInjectionInDays =
      hasMedicationTracking && latestInjection !== null
        ? Math.max(0, intervalDays - dayDiff(latestInjection.dayKey, dayKey))
        : undefined;

    const dayEvents = await ctx.db
      .query("health_events")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("dayKey", dayKey))
      .take(MAX_TRACKER_EVENT_ROWS);

    const latestEntries = dayEvents
      .filter((event) => !event.deletedAt)
      .filter((event) => {
        if (hasMedicationTracking) return true;
        return event.trackerType !== "medication";
      })
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, 5)
      .map((event) => {
        const data = event.data as Record<string, unknown>;
        if (event.trackerType === "weight" && data.entryType === "weight") {
          return { label: "dashboard.entry_weight_logged", dayKey: event.dayKey };
        }
        if (event.trackerType === "steps" && data.entryType === "steps") {
          return { label: "dashboard.entry_logged", dayKey: event.dayKey };
        }
        if (event.trackerType === "medication" && readAnyInjectionPayload(data) !== null) {
          return { label: "dashboard.entry_injection_logged", dayKey: event.dayKey };
        }
        if (event.trackerType === "medication" && readAnySideEffects(data).length > 0) {
          return { label: "dashboard.entry_side_effects", dayKey: event.dayKey };
        }
        if (event.trackerType === "measurement" && data.entryType === "measurements") {
          return { label: "dashboard.entry_measurements_logged", dayKey: event.dayKey };
        }
        const healthMeasurement =
          event.trackerType === "measurement" ? readHealthMeasurementPayload(data) : null;
        if (healthMeasurement?.type === "blood_pressure") {
          return { label: "dashboard.entry_blood_pressure_logged", dayKey: event.dayKey };
        }
        if (healthMeasurement?.type === "glucose") {
          return { label: "dashboard.entry_blood_glucose_logged", dayKey: event.dayKey };
        }
        return { label: "dashboard.entry_logged", dayKey: event.dayKey };
      });

    return {
      setupReady: Boolean(weightTracker && activeGoal),
      currentWeight,
      currentSteps,
      dailyGoalCalories,
      todaySteps,
      todayCalories,
      monthlyGoalDailySteps,
      weeklyGoalCalories,
      remainingCaloriesToday,
      remainingCaloriesWeek,
      remainingWeekDays,
      currentAverageDailySteps,
      totalStepsSoFar,
      targetTotalSteps,
      remainingSteps,
      remainingDays,
      requiredDailySteps,
      daysInMonth,
      daysPassed,
      goalWeight,
      progressPct,
      differenceFromGoal,
      estimatedGoalDayKey,
      desiredLossRate,
      medication,
      nextInjectionInDays,
      latestInjection,
      latestSideEffects,
      weightHistory,
      stepsHistory,
      latestEntries,
    };
  },
});

export const getActivityFeed = query({
  args: {
    dayKey: v.string(),
    days: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { dayKey, days, limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeDays = Math.max(7, Math.min(days ?? 120, 365));
    const safeLimit = Math.max(10, Math.min(limit ?? 60, 200));
    const startDayKey = addDays(dayKey, -safeDays + 1);

    const events = await ctx.db
      .query("health_events")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).gte("dayKey", startDayKey).lte("dayKey", dayKey),
      )
      .take(Math.max(safeLimit * 10, safeDays * 10));

    return events
      .filter((event) => !event.deletedAt && event.source === "manual")
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        const subType = typeof data.subType === "string" ? data.subType : undefined;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          trackerType: event.trackerType,
          entryType: typeof data.entryType === "string" ? data.entryType : "unknown",
          subType,
          data,
        };
      });
  },
});

export const getStepsGoalsForRange = query({
  args: {
    monthKeys: v.array(v.string()),
  },
  handler: async (ctx, { monthKeys }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return {};

    const trackers = await getTrackersByType(ctx, userId);
    const stepsTracker = trackers.steps;
    if (!stepsTracker) return {};

    const rawConfig = (stepsTracker.config ?? {}) as Record<string, unknown>;
    const stepsConfig = normalizeLegacyStepsConfig(rawConfig);

    const result: Record<string, { goal: number; isOverride: boolean }> = {};
    for (const mk of monthKeys) {
      const isOverride = Boolean(
        stepsConfig.monthlyGoals?.[mk] &&
        typeof stepsConfig.monthlyGoals[mk]!.goal === "number" &&
        stepsConfig.monthlyGoals[mk]!.goal > 0
      );
      const goal = resolveMonthlyGoal(stepsConfig, mk);
      if (goal !== undefined) {
        result[mk] = { goal, isOverride };
      }
    }
    return result;
  },
});

export const getReferenceData = query({
  args: {},
  handler: async () => ({
    medications: MEDICATION_OPTIONS,
    sideEffects: SIDE_EFFECT_OPTIONS,
    measurementFields: MEASUREMENT_FIELDS,
  }),
});
