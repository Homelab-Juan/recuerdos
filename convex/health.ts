import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { requireAuth } from "./authHelpers";

const MEDICATION_OPTIONS = [
  "mounjaro",
  "ozempic",
  "wegovy",
  "zepbound",
  "semaglutide",
  "tirzepatide",
  "none",
] as const;

const SIDE_EFFECT_OPTIONS = [
  "nausea",
  "fatigue",
  "headache",
  "constipation",
  "diarrhea",
  "bloating",
  "none",
] as const;

const MEASUREMENT_FIELDS = [
  "body_fat",
  "waist",
  "hips",
  "chest",
  "arms",
  "thighs",
  "calves",
  "neck",
] as const;

type MedicationOption = (typeof MEDICATION_OPTIONS)[number];
type TrackerType = "weight" | "medication" | "measurement";

type TrackerDoc = Doc<"userTrackers">;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDayKey(dayKey: string): Date {
  return new Date(`${dayKey}T12:00:00`);
}

function addDays(dayKey: string, days: number): string {
  const d = parseDayKey(dayKey);
  d.setDate(d.getDate() + days);
  return toDayKey(d);
}

function dayDiff(fromDayKey: string, toDayKeyValue: string): number {
  const from = parseDayKey(fromDayKey).getTime();
  const to = parseDayKey(toDayKeyValue).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

function coerceMedication(value: string): MedicationOption {
  if ((MEDICATION_OPTIONS as readonly string[]).includes(value)) {
    return value as MedicationOption;
  }
  return "none";
}

function estimateGoalDayKey(
  startValue: number,
  targetValue: number,
  desiredRateKgPerWeek: number,
  startDayKey: string,
): string | undefined {
  if (desiredRateKgPerWeek <= 0) return undefined;
  const delta = startValue - targetValue;
  if (delta <= 0) return undefined;
  const weeks = delta / desiredRateKgPerWeek;
  const days = Math.ceil(weeks * 7);
  return addDays(startDayKey, days);
}

async function getTrackersByType(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Record<TrackerType, TrackerDoc | null>> {
  const trackers = await ctx.db
    .query("userTrackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();

  const byType: Record<TrackerType, TrackerDoc | null> = {
    weight: null,
    medication: null,
    measurement: null,
  };

  for (const tracker of trackers) {
    if (tracker.archivedAt) continue;
    if (tracker.type === "weight" && !byType.weight) byType.weight = tracker;
    if (tracker.type === "medication" && !byType.medication) byType.medication = tracker;
    if (tracker.type === "measurement" && !byType.measurement) byType.measurement = tracker;
  }

  return byType;
}

async function ensureTracker(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: TrackerType,
  name: string,
  enabled: boolean,
  config: Record<string, unknown>,
): Promise<Id<"userTrackers">> {
  const existing = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();

  if (existing) {
    await ctx.db.patch(existing._id, {
      name,
      enabled,
      config,
      archivedAt: undefined,
    });
    return existing._id;
  }

  const current = await ctx.db
    .query("userTrackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();

  return await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled,
    sortOrder: current.length,
    config,
  });
}

async function getLatestWeightForTracker(
  ctx: QueryCtx,
  userId: Id<"users">,
  trackerId: Id<"userTrackers">,
) {
  const events = await ctx.db
    .query("trackerEvents")
    .withIndex("by_user_tracker_time", (q) => q.eq("userId", userId).eq("trackerId", trackerId))
    .order("desc")
    .take(20);

  return events.find((event) => {
    if (event.deletedAt) return false;
    const data = event.data as Record<string, unknown>;
    return data.entryType === "weight" && typeof data.weight === "number";
  });
}

const measurementDataValidator = v.object({
  body_fat: v.optional(v.number()),
  waist: v.optional(v.number()),
  hips: v.optional(v.number()),
  chest: v.optional(v.number()),
  arms: v.optional(v.number()),
  thighs: v.optional(v.number()),
  calves: v.optional(v.number()),
  neck: v.optional(v.number()),
});

export const getSetupState = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        isConfigured: false,
        currentWeight: undefined,
        goalWeight: undefined,
        desiredLossRate: 0.5,
        medication: "none" as MedicationOption,
        measurementFields: [] as string[],
      };
    }

    const trackers = await getTrackersByType(ctx, userId);
    const weightTracker = trackers.weight;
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

    return {
      isConfigured: Boolean(weightTracker && activeWeightGoal),
      currentWeight,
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
        latestEntries: [],
        weeklySummary: {
          weightsLogged: 0,
          injectionsLogged: 0,
          sideEffectsLogged: 0,
        },
        medicationStreakWeeks: 0,
      };
    }

    const trackers = await getTrackersByType(ctx, userId);
    const weightTracker = trackers.weight;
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
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", weightTracker._id)
                .gte("dayKey", startDayKey)
                .lte("dayKey", dayKey),
            )
            .collect();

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

    const currentWeight =
      weightHistory.length > 0
        ? weightHistory[weightHistory.length - 1].weight
        : activeGoal?.startValue;

    const goalWeight = activeGoal?.targetValue;
    const startWeight = activeGoal?.startValue;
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
    const intervalDays =
      typeof medicationConfig.intervalDays === "number" && medicationConfig.intervalDays > 0
        ? medicationConfig.intervalDays
        : 7;

    const medicationEvents =
      medicationTracker === null
        ? []
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_time", (q) =>
              q.eq("userId", userId).eq("trackerId", medicationTracker._id),
            )
            .order("desc")
            .take(90);

    const latestInjection = medicationEvents.find((event) => {
      if (event.deletedAt) return false;
      const data = event.data as Record<string, unknown>;
      return data.entryType === "injection";
    }) ?? null;

    const latestSideEffects = medicationEvents.find((event) => {
      if (event.deletedAt) return false;
      const data = event.data as Record<string, unknown>;
      if (data.entryType === "side_effects") return true;
      if (data.entryType !== "injection") return false;
      return Array.isArray(data.sideEffects) && data.sideEffects.length > 0;
    }) ?? null;

    const nextInjectionInDays =
      latestInjection !== null ? Math.max(0, intervalDays - dayDiff(latestInjection.dayKey, dayKey)) : undefined;

    const dayEvents = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("dayKey", dayKey))
      .collect();

    const latestEntries = dayEvents
      .filter((event) => !event.deletedAt)
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, 5)
      .map((event) => {
        const data = event.data as Record<string, unknown>;
        if (event.trackerType === "weight" && data.entryType === "weight") {
          return { label: "Weight logged", dayKey: event.dayKey };
        }
        if (event.trackerType === "medication" && data.entryType === "injection") {
          return { label: "Injection logged", dayKey: event.dayKey };
        }
        if (event.trackerType === "medication" && data.entryType === "side_effects") {
          return { label: "Side effects", dayKey: event.dayKey };
        }
        if (event.trackerType === "measurement" && data.entryType === "measurements") {
          return { label: "Measurements logged", dayKey: event.dayKey };
        }
        return { label: "Entry logged", dayKey: event.dayKey };
      });

    const weekStart = addDays(dayKey, -6);
    const weekMedicationEvents =
      medicationTracker === null
        ? []
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", medicationTracker._id)
                .gte("dayKey", weekStart)
                .lte("dayKey", dayKey),
            )
            .collect();

    const weekWeightEvents =
      weightTracker === null
        ? []
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", weightTracker._id)
                .gte("dayKey", weekStart)
                .lte("dayKey", dayKey),
            )
            .collect();

    const weeklySummary = {
      weightsLogged: weekWeightEvents.filter((event) => {
        if (event.deletedAt) return false;
        const data = event.data as Record<string, unknown>;
        return data.entryType === "weight";
      }).length,
      injectionsLogged: weekMedicationEvents.filter((event) => {
        if (event.deletedAt) return false;
        const data = event.data as Record<string, unknown>;
        return data.entryType === "injection";
      }).length,
      sideEffectsLogged: weekMedicationEvents.filter((event) => {
        if (event.deletedAt) return false;
        const data = event.data as Record<string, unknown>;
        return data.entryType === "side_effects";
      }).length,
    };

    // Streak = count consecutive weeks (including current) with at least one injection.
    let medicationStreakWeeks = 0;
    if (medicationTracker !== null) {
      for (let offset = 0; offset < 12; offset += 1) {
        const end = addDays(dayKey, -offset * 7);
        const start = addDays(end, -6);
        const events = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_tracker_day", (q) =>
            q
              .eq("userId", userId)
              .eq("trackerId", medicationTracker._id)
              .gte("dayKey", start)
              .lte("dayKey", end),
          )
          .collect();

        const hasInjection = events.some((event) => {
          if (event.deletedAt) return false;
          const data = event.data as Record<string, unknown>;
          return data.entryType === "injection";
        });

        if (!hasInjection) break;
        medicationStreakWeeks += 1;
      }
    }

    return {
      setupReady: Boolean(weightTracker && activeGoal),
      currentWeight,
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
      latestEntries,
      weeklySummary,
      medicationStreakWeeks,
    };
  },
});

export const saveSetup = mutation({
  args: {
    currentWeight: v.number(),
    goalWeight: v.number(),
    desiredLossRate: v.number(),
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
      await ctx.db.patch(currentGoal._id, {
        title: "Weight Goal",
        metricKey: "weight",
        startValue: args.currentWeight,
        targetValue: args.goalWeight,
        desiredRate: args.desiredLossRate,
        unit: "kg",
        startDayKey,
        estimatedGoalDayKey,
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

    const sameDayWeight = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_day", (q) =>
        q.eq("userId", userId).eq("trackerId", weightTrackerId).eq("dayKey", startDayKey),
      )
      .collect();

    const hasWeight = sameDayWeight.some((event) => {
      const data = event.data as Record<string, unknown>;
      return !event.deletedAt && data.entryType === "weight";
    });

    if (!hasWeight) {
      await ctx.db.insert("trackerEvents", {
        userId,
        trackerId: weightTrackerId,
        trackerType: "weight",
        occurredAt: now,
        dayKey: startDayKey,
        data: {
          entryType: "weight",
          weight: args.currentWeight,
          note: "Initial setup",
        },
        source: "setup",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(weightTrackerId, { lastEventAt: now });
    }
  },
});

export const logWeight = mutation({
  args: {
    dayKey: v.string(),
    weight: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (args.weight <= 0) throw new Error("El peso debe ser mayor que 0");

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "weight"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de peso primero");

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "weight",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "weight",
        weight: args.weight,
        ...(args.note ? { note: args.note } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: now });
  },
});

export const logInjection = mutation({
  args: {
    dayKey: v.string(),
    medication: v.union(
      v.literal("mounjaro"),
      v.literal("ozempic"),
      v.literal("wegovy"),
      v.literal("zepbound"),
      v.literal("semaglutide"),
      v.literal("tirzepatide"),
      v.literal("none"),
    ),
    doseMg: v.number(),
    site: v.string(),
    sideEffects: v.array(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (args.doseMg <= 0) throw new Error("La dosis debe ser mayor que 0");

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "medication"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de medicación primero");

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "medication",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "injection",
        medication: args.medication,
        doseMg: args.doseMg,
        site: args.site,
        sideEffects: args.sideEffects,
        ...(args.notes ? { notes: args.notes } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, {
      lastEventAt: now,
      enabled: args.medication !== "none",
      config: {
        ...((tracker.config as Record<string, unknown>) ?? {}),
        selectedMedication: args.medication,
      },
    });
  },
});

export const logSideEffects = mutation({
  args: {
    dayKey: v.string(),
    sideEffects: v.array(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "medication"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de medicación primero");

    const sanitizedEffects = args.sideEffects.filter((effect) =>
      (SIDE_EFFECT_OPTIONS as readonly string[]).includes(effect),
    );

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "medication",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "side_effects",
        sideEffects: sanitizedEffects,
        ...(args.notes ? { notes: args.notes } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: now });
  },
});

export const logMeasurements = mutation({
  args: {
    dayKey: v.string(),
    data: measurementDataValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "measurement"))
      .first();

    if (!tracker) throw new Error("Activa mediciones en la configuración");

    const hasAnyValue = Object.values(args.data).some(
      (value) => typeof value === "number" && !Number.isNaN(value),
    );
    if (!hasAnyValue) throw new Error("Agrega al menos una medida");

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "measurement",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "measurements",
        ...args.data,
        ...(args.note ? { note: args.note } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: now });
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
