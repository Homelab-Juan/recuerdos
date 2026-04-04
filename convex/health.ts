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

const INJECTION_CYCLE_LENGTH = 7;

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
type TrackerType = "weight" | "steps" | "calories" | "medication" | "measurement";

type TrackerDoc = Doc<"userTrackers">;

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

type HistorySideEffectRow = {
  eventId: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  sideEffects: SideEffectEntry[];
  notes?: string;
  cycleDay?: number;
  parentEventId?: Id<"trackerEvents">;
  source: "injection_cycle";
};

type InjectionPayload = {
  medication: string;
  doseMg: number;
  site: string;
  cycleLength: number;
};

type HealthMeasurementType = "blood_pressure" | "glucose";

type HealthMeasurementValues = {
  systolic?: number;
  diastolic?: number;
  glucose?: number;
};

type HealthMeasurementPayload = {
  type: HealthMeasurementType;
  values: HealthMeasurementValues;
  unit: string;
  note?: string;
};

const HEALTH_MEASUREMENT_DEFS = {
  blood_pressure: {
    unit: "mmHg",
    requiredFields: ["systolic", "diastolic"],
  },
  glucose: {
    unit: "mg/dL",
    requiredFields: ["glucose"],
  },
} as const satisfies Record<HealthMeasurementType, { unit: string; requiredFields: string[] }>;

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function getHealthSubtype(data: Record<string, unknown>): string | null {
  if (data.entryType !== "health") return null;
  return typeof data.subType === "string" ? data.subType : null;
}

function readInjectionPayload(data: Record<string, unknown>): InjectionPayload | null {
  const subtype = getHealthSubtype(data);
  if (subtype !== "injection") return null;

  const payload = isObjectLike(data.payload) ? data.payload : null;
  if (!payload) return null;
  if (typeof payload.medication !== "string") return null;
  if (typeof payload.doseMg !== "number") return null;
  if (typeof payload.site !== "string") return null;

  const cycleLength =
    typeof payload.cycleLength === "number" && payload.cycleLength > 0
      ? Math.round(payload.cycleLength)
      : INJECTION_CYCLE_LENGTH;

  return {
    medication: payload.medication,
    doseMg: payload.doseMg,
    site: payload.site,
    cycleLength,
  };
}

function readLegacyInjectionPayload(data: Record<string, unknown>): InjectionPayload | null {
  if (data.entryType !== "injection") return null;
  if (typeof data.medication !== "string") return null;
  if (typeof data.doseMg !== "number") return null;
  if (typeof data.site !== "string") return null;

  return {
    medication: data.medication,
    doseMg: data.doseMg,
    site: data.site,
    cycleLength: INJECTION_CYCLE_LENGTH,
  };
}

function readAnyInjectionPayload(data: Record<string, unknown>): InjectionPayload | null {
  return readInjectionPayload(data) ?? readLegacyInjectionPayload(data);
}

function isHealthMeasurementType(value: unknown): value is HealthMeasurementType {
  return value === "blood_pressure" || value === "glucose";
}

function readHealthMeasurementValues(value: unknown): HealthMeasurementValues {
  if (!isObjectLike(value)) return {};

  const values: HealthMeasurementValues = {};
  if (typeof value.systolic === "number" && !Number.isNaN(value.systolic)) {
    values.systolic = value.systolic;
  }
  if (typeof value.diastolic === "number" && !Number.isNaN(value.diastolic)) {
    values.diastolic = value.diastolic;
  }
  if (typeof value.glucose === "number" && !Number.isNaN(value.glucose)) {
    values.glucose = value.glucose;
  }

  return values;
}

function normalizeHealthMeasurementPayload(
  type: HealthMeasurementType,
  values: HealthMeasurementValues,
  note?: string,
): HealthMeasurementPayload {
  const definition = HEALTH_MEASUREMENT_DEFS[type];
  const normalizedValues = readHealthMeasurementValues(values);

  for (const field of definition.requiredFields) {
    const value = normalizedValues[field as keyof HealthMeasurementValues];
    if (typeof value !== "number" || Number.isNaN(value) || value <= 0) {
      throw new Error("Valores de constantes inválidos");
    }
  }

  return {
    type,
    values: normalizedValues,
    unit: definition.unit,
    ...(note?.trim() ? { note: note.trim() } : {}),
  };
}

function readHealthMeasurementPayload(data: Record<string, unknown>): HealthMeasurementPayload | null {
  const subtype = getHealthSubtype(data);

  if (subtype === "measurement") {
    const payload = isObjectLike(data.payload) ? data.payload : null;
    if (!payload || !isHealthMeasurementType(payload.type)) return null;

    try {
      return normalizeHealthMeasurementPayload(
        payload.type,
        readHealthMeasurementValues(payload.values),
        typeof payload.note === "string" ? payload.note : undefined,
      );
    } catch {
      return null;
    }
  }

  if (subtype === "blood_pressure") {
    const payload = isObjectLike(data.payload) ? data.payload : null;
    if (!payload) return null;

    try {
      return normalizeHealthMeasurementPayload(
        "blood_pressure",
        {
          systolic: typeof payload.systolic === "number" ? payload.systolic : undefined,
          diastolic: typeof payload.diastolic === "number" ? payload.diastolic : undefined,
        },
        typeof payload.note === "string" ? payload.note : undefined,
      );
    } catch {
      return null;
    }
  }

  if (subtype === "blood_glucose") {
    const payload = isObjectLike(data.payload) ? data.payload : null;
    if (!payload) return null;

    try {
      return normalizeHealthMeasurementPayload(
        "glucose",
        {
          glucose: typeof payload.glucose === "number" ? payload.glucose : undefined,
        },
        typeof payload.note === "string" ? payload.note : undefined,
      );
    } catch {
      return null;
    }
  }

  return null;
}

function readHealthSideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  const subtype = getHealthSubtype(data);
  if (subtype !== "injection_day_effects") return [];
  const payload = isObjectLike(data.payload) ? data.payload : null;
  const source = payload && Array.isArray(payload.sideEffects) ? payload.sideEffects : [];

  return source
    .map((item) => {
      if (!isObjectLike(item)) return null;
      if (typeof item.effect !== "string") return null;
      const severity =
        typeof item.severity === "number" && item.severity >= 0 ? item.severity : undefined;
      return { effect: item.effect, ...(severity !== undefined ? { severity } : {}) };
    })
    .filter((item): item is SideEffectEntry => Boolean(item));
}

function readLegacySideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  if (data.entryType !== "side_effects") return [];
  if (!Array.isArray(data.sideEffects)) return [];
  return data.sideEffects
    .filter((effect): effect is string => typeof effect === "string")
    .map((effect) => ({ effect }));
}

function readAnySideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  const modern = readHealthSideEffects(data);
  if (modern.length > 0) return modern;
  return readLegacySideEffects(data);
}

function readCycleOnlySideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  return readHealthSideEffects(data);
}

function sanitizeSideEffects(input: SideEffectEntry[]): SideEffectEntry[] {
  return input
    .filter((entry) => (SIDE_EFFECT_OPTIONS as readonly string[]).includes(entry.effect))
    .map((entry) => {
      const severity =
        typeof entry.severity === "number" && entry.severity >= 1 && entry.severity <= 10
          ? Math.round(entry.severity)
          : undefined;
      return {
        effect: entry.effect,
        ...(severity !== undefined ? { severity } : {}),
      };
    });
}

function readEffectNotes(data: Record<string, unknown>): string | undefined {
  const subtype = getHealthSubtype(data);
  if (subtype === "injection_day_effects") {
    const payload = isObjectLike(data.payload) ? data.payload : null;
    return payload && typeof payload.notes === "string" ? payload.notes : undefined;
  }

  if (data.entryType === "side_effects" && typeof data.notes === "string") {
    return data.notes;
  }

  return undefined;
}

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

function getMonthBounds(dayKey: string): { monthStartDayKey: string; monthEndDayKey: string; daysInMonth: number; daysPassed: number } {
  const date = parseDayKey(dayKey);
  const year = date.getFullYear();
  const month = date.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysPassed = Math.max(1, Math.min(daysInMonth, date.getDate()));

  const monthStart = new Date(year, month, 1, 12, 0, 0, 0);
  const monthEnd = new Date(year, month, daysInMonth, 12, 0, 0, 0);

  return {
    monthStartDayKey: toDayKey(monthStart),
    monthEndDayKey: toDayKey(monthEnd),
    daysInMonth,
    daysPassed,
  };
}

function isValidDayKey(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const date = parseDayKey(dayKey);
  return !Number.isNaN(date.getTime()) && toDayKey(date) === dayKey;
}

function mergeOccurredAtWithDayKey(occurredAt: number, dayKey: string): number {
  const base = parseDayKey(dayKey);
  const source = new Date(occurredAt);
  if (Number.isNaN(base.getTime()) || Number.isNaN(source.getTime())) {
    return occurredAt;
  }
  base.setHours(
    source.getHours(),
    source.getMinutes(),
    source.getSeconds(),
    source.getMilliseconds(),
  );
  return base.getTime();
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

function getWeekStartDayKey(dayKey: string): string {
  const date = parseDayKey(dayKey);
  const mondayOffset = (date.getDay() + 6) % 7;
  return addDays(dayKey, -mondayOffset);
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
    steps: null,
    calories: null,
    medication: null,
    measurement: null,
  };

  for (const tracker of trackers) {
    if (tracker.archivedAt) continue;
    if (tracker.type === "weight" && !byType.weight) byType.weight = tracker;
    if (tracker.type === "steps" && !byType.steps) byType.steps = tracker;
    if (tracker.type === "calories" && !byType.calories) byType.calories = tracker;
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

async function getLatestStepsForTracker(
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
    return data.entryType === "steps" && typeof data.steps === "number";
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

const healthMeasurementTypeValidator = v.union(
  v.literal("blood_pressure"),
  v.literal("glucose"),
);

const healthMeasurementValuesValidator = v.object({
  systolic: v.optional(v.number()),
  diastolic: v.optional(v.number()),
  glucose: v.optional(v.number()),
});

const sideEffectEntryValidator = v.object({
  effect: v.string(),
  severity: v.optional(v.number()),
});

async function upsertInjectionCycleDayEffects(
  ctx: MutationCtx,
  userId: Id<"users">,
  injectionEventId: Id<"trackerEvents">,
  dayKey: string,
  cycleDay: number,
  sideEffects: SideEffectEntry[],
  notes?: string,
) {
  const injectionEvent = await ctx.db.get(injectionEventId);
  if (!injectionEvent || injectionEvent.deletedAt || injectionEvent.userId !== userId) {
    throw new Error("Inyección no encontrada");
  }

  const injectionData = (injectionEvent.data ?? {}) as Record<string, unknown>;
  const injectionPayload = readAnyInjectionPayload(injectionData);
  if (!injectionPayload) throw new Error("Evento de inyección inválido");

  const cycleLength = INJECTION_CYCLE_LENGTH;

  if (cycleDay < 1 || cycleDay > INJECTION_CYCLE_LENGTH) {
    throw new Error("cycleDay fuera de rango para el ciclo");
  }

  const cleanedEffects = sanitizeSideEffects(sideEffects);
  const now = Date.now();

  const existing = await ctx.db
    .query("trackerEvents")
    .withIndex("by_user_parent_cycleDay", (q) =>
      q
        .eq("userId", userId)
        .eq("parentEventId", injectionEventId)
        .eq("cycleDay", cycleDay),
    )
    .first();

  const data = {
    entryType: "health",
    subType: "injection_day_effects",
    payload: {
      sideEffects: cleanedEffects,
      ...(notes ? { notes } : {}),
    },
  };

  if (existing) {
    await ctx.db.patch(existing._id, {
      dayKey,
      occurredAt: now,
      cycleLength,
      data,
      source: "manual",
      updatedAt: now,
      deletedAt: undefined,
    });
    await ctx.db.patch(injectionEvent.trackerId, { lastEventAt: now });
    return existing._id;
  }

  const childId = await ctx.db.insert("trackerEvents", {
    userId,
    trackerId: injectionEvent.trackerId,
    trackerType: injectionEvent.trackerType,
    occurredAt: now,
    dayKey,
    parentEventId: injectionEventId,
    cycleDay,
    cycleLength,
    data,
    source: "manual",
    createdAt: now,
    updatedAt: now,
  });

  await ctx.db.patch(injectionEvent.trackerId, { lastEventAt: now });
  return childId;
}

async function getUserHealthTrackers(ctx: QueryCtx, userId: Id<"users">) {
  const trackers = await getTrackersByType(ctx, userId);
  return {
    weightTracker: trackers.weight,
    stepsTracker: trackers.steps,
    caloriesTracker: trackers.calories,
    medicationTracker: trackers.medication,
    measurementTracker: trackers.measurement,
  };
}

async function getOwnedEventOrThrow(
  ctx: MutationCtx,
  userId: Id<"users">,
  eventId: Id<"trackerEvents">,
) {
  const event = await ctx.db.get(eventId);
  if (!event || event.deletedAt || event.userId !== userId) {
    throw new Error("Evento no encontrado");
  }
  return event;
}

function eventIsWeight(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "weight" && data.entryType === "weight";
}

function eventIsSteps(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "steps" && data.entryType === "steps";
}

function eventIsMeasurements(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "measurement" && data.entryType === "measurements";
}

function eventIsHealthMeasurement(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "measurement" && readHealthMeasurementPayload(data) !== null;
}

function eventIsInjection(event: Doc<"trackerEvents">): boolean {
  if (event.trackerType !== "medication" || event.parentEventId) return false;
  const data = (event.data ?? {}) as Record<string, unknown>;
  return readAnyInjectionPayload(data) !== null;
}

function readMeasurementValues(data: Record<string, unknown>): Record<string, number> {
  const payload: Record<string, number> = {};
  for (const field of MEASUREMENT_FIELDS) {
    const value = data[field];
    if (typeof value === "number" && !Number.isNaN(value)) {
      payload[field] = value;
    }
  }
  return payload;
}

async function getMeasurementTrackerOrThrow(ctx: MutationCtx, userId: Id<"users">) {
  const tracker = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "measurement"))
    .first();

  if (!tracker) throw new Error("Activa mediciones en la configuración");
  return tracker;
}

function eventToSideEffectRow(event: Doc<"trackerEvents">): HistorySideEffectRow | null {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const sideEffects = readCycleOnlySideEffects(data);
  if (sideEffects.length === 0) return null;

  const notes = readEffectNotes(data);
  return {
    eventId: event._id,
    dayKey: event.dayKey,
    occurredAt: event.occurredAt,
    sideEffects,
    ...(notes ? { notes } : {}),
    ...(typeof event.cycleDay === "number" ? { cycleDay: Math.round(event.cycleDay) } : {}),
    ...(event.parentEventId ? { parentEventId: event.parentEventId } : {}),
    source: "injection_cycle",
  };
}

export const getSetupState = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        isConfigured: false,
        currentWeight: undefined,
        currentSteps: undefined,
        monthlyGoalDailySteps: undefined,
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
    const stepsConfig = (stepsTracker?.config ?? {}) as Record<string, unknown>;
    const monthlyGoalDailyStepsRaw =
      typeof stepsConfig.monthlyGoalDailySteps === "number"
        ? stepsConfig.monthlyGoalDailySteps
        : typeof stepsConfig.goalDaily === "number"
          ? stepsConfig.goalDaily
          : undefined;
    const monthlyGoalDailySteps =
      typeof monthlyGoalDailyStepsRaw === "number" && monthlyGoalDailyStepsRaw > 0
        ? Math.round(monthlyGoalDailyStepsRaw)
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
      monthlyGoalDailySteps,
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

    const stepsEvents =
      stepsTracker === null
        ? []
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", stepsTracker._id)
                .gte("dayKey", startDayKey)
                .lte("dayKey", dayKey),
            )
            .collect();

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
            .query("trackerEvents")
            .withIndex("by_user_tracker_time", (q) =>
              q.eq("userId", userId).eq("trackerId", medicationTracker._id),
            )
            .order("desc")
            .take(90);

    const stepsConfig = (stepsTracker?.config ?? {}) as Record<string, unknown>;
    const monthlyGoalDailyStepsRaw =
      typeof stepsConfig.monthlyGoalDailySteps === "number"
        ? stepsConfig.monthlyGoalDailySteps
        : typeof stepsConfig.goalDaily === "number"
          ? stepsConfig.goalDaily
          : undefined;
    const monthlyGoalDailySteps =
      typeof monthlyGoalDailyStepsRaw === "number" && monthlyGoalDailyStepsRaw > 0
        ? Math.round(monthlyGoalDailyStepsRaw)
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

    const { monthStartDayKey, monthEndDayKey, daysInMonth, daysPassed } = getMonthBounds(dayKey);
    const monthStepsEvents =
      stepsTracker === null
        ? []
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", stepsTracker._id)
                .gte("dayKey", monthStartDayKey)
                .lte("dayKey", monthEndDayKey),
            )
            .collect();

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
    // Include the selected day in the remaining-days window so daily required
    // steps are spread across the full month horizon (today included).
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
            .query("trackerEvents")
            .withIndex("by_user_tracker_day", (q) =>
              q
                .eq("userId", userId)
                .eq("trackerId", caloriesTracker._id)
                .gte("dayKey", weekStartDayKey)
                .lte("dayKey", dayKey),
            )
            .collect();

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
    const weekOffset = (parseDayKey(dayKey).getDay() + 6) % 7;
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
      .query("trackerEvents")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("dayKey", dayKey))
      .collect();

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

export const saveSetup = mutation({
  args: {
    currentWeight: v.number(),
    goalWeight: v.number(),
    desiredLossRate: v.number(),
    dailyGoalSteps: v.optional(v.number()),
    dailyGoalCalories: v.optional(v.number()),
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
    if (args.dailyGoalSteps !== undefined && Math.round(args.dailyGoalSteps) <= 0) {
      throw new Error("La meta diaria de pasos debe ser mayor que 0");
    }
    if (args.dailyGoalCalories !== undefined && Math.round(args.dailyGoalCalories) <= 0) {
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

    const existingStepsTracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();
    const existingStepsConfig = (existingStepsTracker?.config ?? {}) as Record<string, unknown>;
    const existingDailyGoalRaw =
      typeof existingStepsConfig.monthlyGoalDailySteps === "number"
        ? existingStepsConfig.monthlyGoalDailySteps
        : typeof existingStepsConfig.goalDaily === "number"
          ? existingStepsConfig.goalDaily
          : undefined;
    const normalizedDailyGoalSteps =
      args.dailyGoalSteps !== undefined
        ? Math.round(args.dailyGoalSteps)
        : typeof existingDailyGoalRaw === "number" && existingDailyGoalRaw > 0
          ? Math.round(existingDailyGoalRaw)
          : 10000;

    const existingCaloriesTracker = await ctx.db
      .query("userTrackers")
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
      args.dailyGoalCalories !== undefined
        ? Math.round(args.dailyGoalCalories)
        : typeof existingDailyGoalCaloriesRaw === "number" && existingDailyGoalCaloriesRaw > 0
          ? Math.round(existingDailyGoalCaloriesRaw)
          : undefined;

    await ensureTracker(ctx, userId, "steps", "Steps", true, {
      unit: "steps",
      goalDaily: normalizedDailyGoalSteps,
      monthlyGoalDailySteps: normalizedDailyGoalSteps,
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
      await ctx.db.insert("trackerEvents", {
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

export const logSteps = mutation({
  args: {
    dayKey: v.string(),
    steps: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (args.steps < 0) throw new Error("Los pasos no pueden ser negativos");

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de pasos primero");

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "steps",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "steps",
        steps: Math.round(args.steps),
        ...(args.note ? { note: args.note } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: now });
  },
});

export const setMonthlyStepsGoal = mutation({
  args: {
    dailyGoalSteps: v.number(),
  },
  handler: async (ctx, { dailyGoalSteps }) => {
    const userId = await requireAuth(ctx);
    const normalizedGoal = Math.round(dailyGoalSteps);
    if (normalizedGoal <= 0) {
      throw new Error("La meta diaria de pasos debe ser mayor que 0");
    }

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();

    if (!tracker) {
      await ensureTracker(ctx, userId, "steps", "Steps", true, {
        unit: "steps",
        goalDaily: normalizedGoal,
        monthlyGoalDailySteps: normalizedGoal,
      });
      return { dailyGoalSteps: normalizedGoal };
    }

    const currentConfig = (tracker.config ?? {}) as Record<string, unknown>;
    await ctx.db.patch(tracker._id, {
      enabled: true,
      config: {
        ...currentConfig,
        goalDaily: normalizedGoal,
        monthlyGoalDailySteps: normalizedGoal,
      },
    });

    return { dailyGoalSteps: normalizedGoal };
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
    const normalizedCycleLength = INJECTION_CYCLE_LENGTH;

    const injectionEventId = await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "medication",
      occurredAt: now,
      dayKey: args.dayKey,
      cycleLength: normalizedCycleLength,
      data: {
        entryType: "health",
        subType: "injection",
        payload: {
          medication: args.medication,
          doseMg: args.doseMg,
          site: args.site,
          cycleLength: normalizedCycleLength,
          ...(args.notes?.trim() ? { notes: args.notes.trim() } : {}),
        },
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

    return { injectionEventId };
  },
});

export const logInjectionDayEffects = mutation({
  args: {
    injectionEventId: v.id("trackerEvents"),
    dayKey: v.string(),
    cycleDay: v.number(),
    sideEffects: v.array(sideEffectEntryValidator),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const cycleDay = Math.round(args.cycleDay);
    if (cycleDay < 1 || cycleDay > INJECTION_CYCLE_LENGTH) {
      throw new Error("cycleDay debe estar entre 1 y 7");
    }

    const childEventId = await upsertInjectionCycleDayEffects(
      ctx,
      userId,
      args.injectionEventId,
      args.dayKey,
      cycleDay,
      args.sideEffects,
      args.notes?.trim(),
    );

    return { childEventId };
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

    const recentEvents = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", tracker._id),
      )
      .order("desc")
      .take(120);

    const parentInjection = recentEvents.find((event) => {
      if (event.deletedAt) return false;
      if (event.parentEventId) return false;
      const data = (event.data ?? {}) as Record<string, unknown>;
      const payload = readAnyInjectionPayload(data);
      if (!payload) return false;
      const cycleLength =
        typeof event.cycleLength === "number" && event.cycleLength > 0
          ? Math.round(event.cycleLength)
          : payload.cycleLength;
      const delta = dayDiff(event.dayKey, args.dayKey);
      return delta >= 0 && delta < cycleLength;
    });

    if (!parentInjection) {
      throw new Error("Primero registra una inyección para este ciclo");
    }

    const cycleLength =
      typeof parentInjection.cycleLength === "number" && parentInjection.cycleLength > 0
        ? Math.round(parentInjection.cycleLength)
        : INJECTION_CYCLE_LENGTH;
    const cycleDay = dayDiff(parentInjection.dayKey, args.dayKey) + 1;
    if (cycleDay < 1 || cycleDay > cycleLength) {
      throw new Error("Ese día está fuera del ciclo de la inyección");
    }

    const sideEffects = args.sideEffects
      .filter((effect): effect is string => typeof effect === "string")
      .map((effect) => ({ effect }));

    const childEventId = await upsertInjectionCycleDayEffects(
      ctx,
      userId,
      parentInjection._id,
      args.dayKey,
      cycleDay,
      sideEffects,
      args.notes?.trim(),
    );

    return { childEventId, injectionEventId: parentInjection._id, cycleDay };
  },
});

export const getActiveInjectionCycleDay = query({
  args: {
    dayKey: v.string(),
  },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const trackers = await getTrackersByType(ctx, userId);
    const medicationTracker = trackers.medication;
    if (!medicationTracker) return null;

    const medicationConfig = (medicationTracker.config ?? {}) as Record<string, unknown>;
    const selectedMedication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";
    if (selectedMedication === "none" || medicationTracker.enabled === false) return null;

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", medicationTracker._id),
      )
      .order("desc")
      .take(120);

    const activeInjection = events.find((event) => {
      if (event.deletedAt) return false;
      if (event.parentEventId) return false;
      const data = (event.data ?? {}) as Record<string, unknown>;
      const payload = readAnyInjectionPayload(data);
      if (!payload) return false;

      const cycleLength =
        typeof event.cycleLength === "number" && event.cycleLength > 0
          ? Math.round(event.cycleLength)
          : INJECTION_CYCLE_LENGTH;

      const delta = dayDiff(event.dayKey, dayKey);
      return delta >= 0 && delta < cycleLength;
    });

    if (!activeInjection) return null;

    const data = (activeInjection.data ?? {}) as Record<string, unknown>;
    const payload = readAnyInjectionPayload(data);
    if (!payload) return null;

    const cycleLength =
      typeof activeInjection.cycleLength === "number" && activeInjection.cycleLength > 0
        ? Math.round(activeInjection.cycleLength)
        : INJECTION_CYCLE_LENGTH;
    const cycleDay = dayDiff(activeInjection.dayKey, dayKey) + 1;

    if (cycleDay < 1 || cycleDay > cycleLength) return null;

    const child = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_parent_cycleDay", (q) =>
        q
          .eq("userId", userId)
          .eq("parentEventId", activeInjection._id)
          .eq("cycleDay", cycleDay),
      )
      .first();

    const childData = (child?.data ?? {}) as Record<string, unknown>;
    const childPayload = isObjectLike(childData.payload) ? childData.payload : null;

    return {
      injectionEventId: activeInjection._id,
      injectionDayKey: activeInjection.dayKey,
      medication: payload.medication,
      doseMg: payload.doseMg,
      cycleDay,
      cycleLength,
      dayKey,
      existingEffects: child && !child.deletedAt ? readHealthSideEffects(childData) : [],
      existingNotes:
        child && !child.deletedAt && childPayload && typeof childPayload.notes === "string"
          ? childPayload.notes
          : "",
    };
  },
});

export const getInjectionCycle = query({
  args: {
    injectionEventId: v.id("trackerEvents"),
  },
  handler: async (ctx, { injectionEventId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const injection = await ctx.db.get(injectionEventId);
    if (!injection || injection.deletedAt || injection.userId !== userId) return null;

    const injectionData = (injection.data ?? {}) as Record<string, unknown>;
    const payload = readAnyInjectionPayload(injectionData);
    if (!payload) return null;

    const cycleLength = INJECTION_CYCLE_LENGTH;

    const childEvents = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_parent", (q) =>
        q.eq("userId", userId).eq("parentEventId", injectionEventId),
      )
      .collect();

    const childByDay = new Map<number, { eventId: Id<"trackerEvents">; effects: SideEffectEntry[]; notes?: string }>();
    for (const child of childEvents) {
      if (child.deletedAt) continue;
      if (typeof child.cycleDay !== "number") continue;

      const childData = (child.data ?? {}) as Record<string, unknown>;
      const subtype = getHealthSubtype(childData);
      if (subtype !== "injection_day_effects") continue;

      const payloadData = isObjectLike(childData.payload) ? childData.payload : {};
      const effects = readHealthSideEffects(childData);
      const notes = typeof payloadData.notes === "string" ? payloadData.notes : undefined;
      childByDay.set(Math.round(child.cycleDay), {
        eventId: child._id,
        effects,
        ...(notes ? { notes } : {}),
      });
    }

    const days = Array.from({ length: cycleLength }, (_, idx) => {
      const cycleDay = idx + 1;
      const existing = childByDay.get(cycleDay);
      return {
        cycleDay,
        dayKey: addDays(injection.dayKey, cycleDay - 1),
        eventId: existing?.eventId,
        effects: existing?.effects ?? [],
        notes: existing?.notes,
      };
    });

    return {
      injection: {
        _id: injection._id,
        dayKey: injection.dayKey,
        occurredAt: injection.occurredAt,
        medication: payload.medication,
        doseMg: payload.doseMg,
        site: payload.site,
        cycleLength,
      },
      days,
    };
  },
});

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
      .query("trackerEvents")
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

export const listStepsHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // Cap raised to 800 to cover the day strip (365 past days × potentially
    // 2 events per day from external ingestion + manual entry).
    const safeLimit = Math.max(10, Math.min(limit ?? 120, 800));
    const { stepsTracker } = await getUserHealthTrackers(ctx, userId);
    if (!stepsTracker) return [];

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", stepsTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    const filtered = events.filter((event) => !event.deletedAt && eventIsSteps(event));

    // Deduplicate by dayKey — keep the most recent event per day (already
    // desc-ordered by occurredAt, so first seen wins).
    const seenDays = new Set<string>();
    const deduplicated = filtered.filter((event) => {
      if (seenDays.has(event.dayKey)) return false;
      seenDays.add(event.dayKey);
      return true;
    });

    return deduplicated
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          steps: Math.round(data.steps as number),
          note: typeof data.note === "string" ? data.note : undefined,
        };
      });
  },
});

export const listMeasurementHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 300));
    const { measurementTracker } = await getUserHealthTrackers(ctx, userId);
    if (!measurementTracker) return [];

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", measurementTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    return events
      .filter((event) => !event.deletedAt && eventIsMeasurements(event))
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          values: readMeasurementValues(data),
          note: typeof data.note === "string" ? data.note : undefined,
        };
      });
  },
});

export const listHealthMeasurements = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 300));
    const { measurementTracker } = await getUserHealthTrackers(ctx, userId);
    if (!measurementTracker) return [];

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", measurementTracker._id),
      )
      .order("desc")
      .take(safeLimit * 3);

    return events
      .filter((event) => !event.deletedAt && eventIsHealthMeasurement(event))
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        const payload = readHealthMeasurementPayload(data);
        if (!payload) return null;

        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          type: payload.type,
          values: payload.values,
          unit: payload.unit,
          note: payload.note,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  },
});

export const listSideEffectsHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 180, 400));
    const { medicationTracker } = await getUserHealthTrackers(ctx, userId);
    if (!medicationTracker) return [];

    const medicationConfig = (medicationTracker.config ?? {}) as Record<string, unknown>;
    const selectedMedication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";
    if (selectedMedication === "none" || medicationTracker.enabled === false) return [];

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", medicationTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    return events
      .filter((event) => !event.deletedAt)
      .map((event) => eventToSideEffectRow(event))
      .filter((row): row is HistorySideEffectRow => Boolean(row))
      .slice(0, safeLimit);
  },
});

export const listInjectionCycles = query({
  args: {
    dayKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { dayKey, limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const todayKey = dayKey ?? toDayKey(new Date());
    const safeLimit = Math.max(3, Math.min(limit ?? 12, 30));

    const trackers = await getTrackersByType(ctx, userId);
    const medicationTracker = trackers.medication;
    if (!medicationTracker) return [];

    const medicationConfig = (medicationTracker.config ?? {}) as Record<string, unknown>;
    const selectedMedication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";
    if (selectedMedication === "none" || medicationTracker.enabled === false) return [];

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", medicationTracker._id),
      )
      .order("desc")
      .take(240);

    const injections = events
      .filter((event) => {
        if (event.deletedAt) return false;
        if (event.parentEventId) return false;
        const data = (event.data ?? {}) as Record<string, unknown>;
        return readAnyInjectionPayload(data) !== null;
      })
      .slice(0, safeLimit);

    const summaries = await Promise.all(
      injections.map(async (injection) => {
        const injectionData = (injection.data ?? {}) as Record<string, unknown>;
        const payload = readAnyInjectionPayload(injectionData);
        if (!payload) return null;

        const cycleLength = INJECTION_CYCLE_LENGTH;

        const childEvents = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_parent", (q) =>
            q.eq("userId", userId).eq("parentEventId", injection._id),
          )
          .collect();

        const byCycleDay = new Map<number, SideEffectEntry[]>();
        for (const child of childEvents) {
          if (child.deletedAt || typeof child.cycleDay !== "number") continue;
          const childData = (child.data ?? {}) as Record<string, unknown>;
          const subtype = getHealthSubtype(childData);
          if (subtype !== "injection_day_effects") continue;
          byCycleDay.set(Math.round(child.cycleDay), readHealthSideEffects(childData));
        }

        const counts = new Map<string, number>();
        let daysLogged = 0;
        const elapsed = Math.max(0, dayDiff(injection.dayKey, todayKey)) + 1;

        const dayStatuses = Array.from({ length: cycleLength }, (_, idx) => {
          const cycleDay = idx + 1;
          const effects = byCycleDay.get(cycleDay) ?? [];
          if (effects.length > 0) daysLogged += 1;
          for (const entry of effects) {
            counts.set(entry.effect, (counts.get(entry.effect) ?? 0) + 1);
          }
          const reached = cycleDay <= elapsed;
          return {
            cycleDay,
            effectsCount: effects.length,
            reached,
          };
        });

        const mostCommonEffects = Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([effect]) => effect);

        return {
          injection: {
            _id: injection._id,
            dayKey: injection.dayKey,
            occurredAt: injection.occurredAt,
            medication: payload.medication,
            doseMg: payload.doseMg,
            site: payload.site,
            cycleLength,
          },
          dayStatuses,
          daysLogged,
          mostCommonEffects,
          completionPercent: Math.round((daysLogged / cycleLength) * 100),
        };
      }),
    );

    return summaries.filter((item): item is NonNullable<typeof item> => Boolean(item));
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

export const createHealthMeasurement = mutation({
  args: {
    type: healthMeasurementTypeValidator,
    occurredAt: v.number(),
    values: healthMeasurementValuesValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const tracker = await getMeasurementTrackerOrThrow(ctx, userId);
    const payload = normalizeHealthMeasurementPayload(args.type, args.values, args.note);

    const occurredAt = Math.round(args.occurredAt);
    const dayKey = toDayKey(new Date(occurredAt));
    const now = Date.now();

    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "measurement",
      occurredAt,
      dayKey,
      data: {
        entryType: "health",
        subType: "measurement",
        payload,
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: occurredAt, enabled: true });
  },
});

export const updateWeightEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    weight: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, weight, note }) => {
    const userId = await requireAuth(ctx);
    if (weight <= 0) throw new Error("El peso debe ser mayor que 0");

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsWeight(event)) {
      throw new Error("El evento no es de peso");
    }

    const nextData = {
      entryType: "weight",
      weight,
      ...(note?.trim() ? { note: note.trim() } : {}),
    };

    await ctx.db.patch(eventId, {
      data: nextData,
      updatedAt: Date.now(),
    });
  },
});

export const updateStepsEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    steps: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, steps, note }) => {
    const userId = await requireAuth(ctx);
    if (steps < 0) throw new Error("Los pasos no pueden ser negativos");

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsSteps(event)) {
      throw new Error("El evento no es de pasos");
    }

    const nextData = {
      entryType: "steps",
      steps: Math.round(steps),
      ...(note?.trim() ? { note: note.trim() } : {}),
    };

    await ctx.db.patch(eventId, {
      data: nextData,
      updatedAt: Date.now(),
    });
  },
});

export const updateMeasurementEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    data: measurementDataValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, data, note }) => {
    const userId = await requireAuth(ctx);

    const hasAnyValue = Object.values(data).some(
      (value) => typeof value === "number" && !Number.isNaN(value),
    );
    if (!hasAnyValue) throw new Error("Agrega al menos una medida");

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsMeasurements(event)) {
      throw new Error("El evento no es de mediciones");
    }

    await ctx.db.patch(eventId, {
      data: {
        entryType: "measurements",
        ...data,
        ...(note?.trim() ? { note: note.trim() } : {}),
      },
      updatedAt: Date.now(),
    });
  },
});

export const updateHealthMeasurement = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    type: healthMeasurementTypeValidator,
    occurredAt: v.number(),
    values: healthMeasurementValuesValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, type, occurredAt, values, note }) => {
    const userId = await requireAuth(ctx);
    const payload = normalizeHealthMeasurementPayload(type, values, note);

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsHealthMeasurement(event)) {
      throw new Error("El evento no es una constante");
    }

    const normalizedOccurredAt = Math.round(occurredAt);
    await ctx.db.patch(eventId, {
      dayKey: toDayKey(new Date(normalizedOccurredAt)),
      occurredAt: normalizedOccurredAt,
      data: {
        entryType: "health",
        subType: "measurement",
        payload,
      },
      updatedAt: Date.now(),
    });
  },
});

export const deleteHealthMeasurement = mutation({
  args: {
    eventId: v.id("trackerEvents"),
  },
  handler: async (ctx, { eventId }) => {
    const userId = await requireAuth(ctx);

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsHealthMeasurement(event)) {
      throw new Error("El evento no es una constante");
    }

    await ctx.db.patch(eventId, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { deleted: true };
  },
});

export const updateInjectionEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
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
  },
  handler: async (ctx, { eventId, medication, doseMg, site }) => {
    const userId = await requireAuth(ctx);
    if (doseMg <= 0) throw new Error("La dosis debe ser mayor que 0");

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    if (!eventIsInjection(event)) {
      throw new Error("El evento no es de inyección");
    }

    const eventData = (event.data ?? {}) as Record<string, unknown>;
    const payload = readAnyInjectionPayload(eventData);
    if (!payload) {
      throw new Error("Evento de inyección inválido");
    }

    await ctx.db.patch(eventId, {
      data: {
        entryType: "health",
        subType: "injection",
        payload: {
          medication,
          doseMg,
          site,
          cycleLength: payload.cycleLength,
        },
      },
      updatedAt: Date.now(),
    });
  },
});

export const updateSideEffectsEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    sideEffects: v.array(sideEffectEntryValidator),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, sideEffects, notes }) => {
    const userId = await requireAuth(ctx);

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    const data = (event.data ?? {}) as Record<string, unknown>;
    const subtype = getHealthSubtype(data);
    const normalizedEffects = sanitizeSideEffects(sideEffects);

    if (subtype === "injection_day_effects") {
      await ctx.db.patch(eventId, {
        data: {
          entryType: "health",
          subType: "injection_day_effects",
          payload: {
            sideEffects: normalizedEffects,
            ...(notes?.trim() ? { notes: notes.trim() } : {}),
          },
        },
        updatedAt: Date.now(),
      });
      return;
    }

    throw new Error("El evento no es de efectos secundarios");
  },
});

export const updateEntryDayKey = mutation({
  args: {
    eventId: v.id("trackerEvents"),
    dayKey: v.string(),
  },
  handler: async (ctx, { eventId, dayKey }) => {
    const userId = await requireAuth(ctx);
    if (!isValidDayKey(dayKey)) {
      throw new Error("Formato de fecha inválido. Usa YYYY-MM-DD");
    }

    const now = Date.now();
    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    const eventData = (event.data ?? {}) as Record<string, unknown>;
    const eventSubtype = getHealthSubtype(eventData);
    const injectionPayload = readAnyInjectionPayload(eventData);

    const patchBase = {
      dayKey,
      occurredAt: mergeOccurredAtWithDayKey(event.occurredAt, dayKey),
      updatedAt: now,
    };

    if (injectionPayload && !event.parentEventId) {
      const cycleLength =
        typeof event.cycleLength === "number" && event.cycleLength > 0
          ? Math.round(event.cycleLength)
          : INJECTION_CYCLE_LENGTH;

      const children = await ctx.db
        .query("trackerEvents")
        .withIndex("by_user_parent", (q) => q.eq("userId", userId).eq("parentEventId", eventId))
        .collect();

      const recalculated = children
        .filter((child) => !child.deletedAt)
        .map((child) => {
          const nextCycleDay = dayDiff(dayKey, child.dayKey) + 1;
          return {
            child,
            nextCycleDay,
          };
        });

      if (recalculated.some((item) => item.nextCycleDay < 1 || item.nextCycleDay > cycleLength)) {
        throw new Error("La nueva fecha deja días fuera del ciclo de inyección");
      }

      const usedCycleDays = new Set<number>();
      for (const item of recalculated) {
        if (usedCycleDays.has(item.nextCycleDay)) {
          throw new Error("La nueva fecha genera días duplicados en el ciclo");
        }
        usedCycleDays.add(item.nextCycleDay);
      }

      await ctx.db.patch(eventId, patchBase);
      for (const item of recalculated) {
        await ctx.db.patch(item.child._id, {
          cycleDay: item.nextCycleDay,
          cycleLength,
          updatedAt: now,
        });
      }
      return;
    }

    if (eventSubtype === "injection_day_effects") {
      if (!event.parentEventId) {
        throw new Error("Evento hijo inválido");
      }

      const parent = await getOwnedEventOrThrow(ctx, userId, event.parentEventId);
      const parentData = (parent.data ?? {}) as Record<string, unknown>;
      const parentInjection = readAnyInjectionPayload(parentData);
      if (!parentInjection) {
        throw new Error("Inyección padre inválida");
      }

      const cycleLength =
        typeof parent.cycleLength === "number" && parent.cycleLength > 0
          ? Math.round(parent.cycleLength)
          : INJECTION_CYCLE_LENGTH;

      const nextCycleDay = dayDiff(parent.dayKey, dayKey) + 1;
      if (nextCycleDay < 1 || nextCycleDay > cycleLength) {
        throw new Error("La fecha debe estar dentro del ciclo de inyección");
      }

      const sibling = await ctx.db
        .query("trackerEvents")
        .withIndex("by_user_parent_cycleDay", (q) =>
          q
            .eq("userId", userId)
            .eq("parentEventId", parent._id)
            .eq("cycleDay", nextCycleDay),
        )
        .first();

      if (sibling && sibling._id !== event._id && !sibling.deletedAt) {
        throw new Error("Ya existe un registro para ese día del ciclo");
      }

      await ctx.db.patch(eventId, {
        ...patchBase,
        cycleDay: nextCycleDay,
        cycleLength,
      });
      return;
    }

    await ctx.db.patch(eventId, patchBase);
  },
});

export const deleteInjectionDayEffects = mutation({
  args: {
    injectionEventId: v.id("trackerEvents"),
    cycleDay: v.number(),
  },
  handler: async (ctx, { injectionEventId, cycleDay }) => {
    const userId = await requireAuth(ctx);
    const normalizedCycleDay = Math.round(cycleDay);
    if (normalizedCycleDay < 1 || normalizedCycleDay > INJECTION_CYCLE_LENGTH) {
      throw new Error("cycleDay debe estar entre 1 y 7");
    }

    const injectionEvent = await getOwnedEventOrThrow(ctx, userId, injectionEventId);
    const injectionData = (injectionEvent.data ?? {}) as Record<string, unknown>;
    if (!readAnyInjectionPayload(injectionData)) {
      throw new Error("Evento de inyección inválido");
    }

    const childEvent = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_parent_cycleDay", (q) =>
        q
          .eq("userId", userId)
          .eq("parentEventId", injectionEventId)
          .eq("cycleDay", normalizedCycleDay),
      )
      .first();

    if (!childEvent || childEvent.deletedAt) {
      return { deleted: false };
    }

    await ctx.db.patch(childEvent._id, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { deleted: true };
  },
});

export const deleteHistoryEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
  },
  handler: async (ctx, { eventId }) => {
    const userId = await requireAuth(ctx);
    const now = Date.now();

    const event = await getOwnedEventOrThrow(ctx, userId, eventId);
    const data = (event.data ?? {}) as Record<string, unknown>;
    const isInjection = !event.parentEventId && readAnyInjectionPayload(data) !== null;

    if (isInjection) {
      const children = await ctx.db
        .query("trackerEvents")
        .withIndex("by_user_parent", (q) => q.eq("userId", userId).eq("parentEventId", eventId))
        .collect();

      for (const child of children) {
        if (child.deletedAt) continue;
        await ctx.db.patch(child._id, {
          deletedAt: now,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(eventId, {
      deletedAt: now,
      updatedAt: now,
    });

    return { deleted: true, cascade: isInjection };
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

export const migrateLegacyHealthMeasurements = mutation({
  args: {
    dryRun: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { dryRun, limit }) => {
    const userId = await requireAuth(ctx);
    const { measurementTracker } = await getUserHealthTrackers(ctx, userId);
    if (!measurementTracker) {
      return { scanned: 0, migrated: 0, skipped: 0, dryRun: Boolean(dryRun) };
    }

    const safeLimit = Math.max(10, Math.min(limit ?? 300, 1000));
    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", measurementTracker._id),
      )
      .order("desc")
      .take(safeLimit);

    const legacyEvents = events.filter((event) => {
      if (event.deletedAt) return false;
      const data = (event.data ?? {}) as Record<string, unknown>;
      const subtype = getHealthSubtype(data);
      return subtype === "blood_pressure" || subtype === "blood_glucose";
    });

    let migrated = 0;
    let skipped = 0;

    for (const event of legacyEvents) {
      const payload = readHealthMeasurementPayload((event.data ?? {}) as Record<string, unknown>);
      if (!payload) {
        skipped += 1;
        continue;
      }

      if (!dryRun) {
        await ctx.db.patch(event._id, {
          data: {
            entryType: "health",
            subType: "measurement",
            payload,
          },
          updatedAt: Date.now(),
        });
      }

      migrated += 1;
    }

    return {
      scanned: legacyEvents.length,
      migrated,
      skipped,
      dryRun: Boolean(dryRun),
    };
  },
});

export const migrateLegacySideEffectsToCycleChildren = mutation({
  args: {
    dryRun: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { dryRun, limit }) => {
    const userId = await requireAuth(ctx);
    const trackers = await getTrackersByType(ctx, userId);
    const medicationTracker = trackers.medication;
    if (!medicationTracker) {
      return { scanned: 0, migrated: 0, skipped: 0 };
    }

    const safeLimit = Math.max(10, Math.min(limit ?? 300, 1000));
    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", medicationTracker._id),
      )
      .order("desc")
      .take(safeLimit);

    const injections = events.filter((event) => {
      if (event.deletedAt) return false;
      const data = (event.data ?? {}) as Record<string, unknown>;
      return readAnyInjectionPayload(data) !== null;
    });

    const legacyEffects = events.filter((event) => {
      if (event.deletedAt) return false;
      if (event.parentEventId) return false;
      const data = (event.data ?? {}) as Record<string, unknown>;
      return data.entryType === "side_effects";
    });

    let migrated = 0;
    let skipped = 0;

    for (const event of legacyEffects) {
      const data = (event.data ?? {}) as Record<string, unknown>;
      const sideEffects = readLegacySideEffects(data);

      const candidate = injections.find((inj) => {
        const injData = (inj.data ?? {}) as Record<string, unknown>;
        const payload = readAnyInjectionPayload(injData);
        if (!payload) return false;
        const cycleLength =
          typeof inj.cycleLength === "number" && inj.cycleLength > 0
            ? Math.round(inj.cycleLength)
            : payload.cycleLength;
        const delta = dayDiff(inj.dayKey, event.dayKey);
        return delta >= 0 && delta < cycleLength;
      });

      if (!candidate) {
        skipped += 1;
        continue;
      }

      const cycleDay = dayDiff(candidate.dayKey, event.dayKey) + 1;
      if (cycleDay < 1) {
        skipped += 1;
        continue;
      }

      if (!dryRun) {
        const childData = {
          entryType: "health",
          subType: "injection_day_effects",
          payload: {
            sideEffects: sanitizeSideEffects(sideEffects),
            ...(typeof data.notes === "string" ? { notes: data.notes } : {}),
          },
        };

        const existing = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_parent_cycleDay", (q) =>
            q
              .eq("userId", userId)
              .eq("parentEventId", candidate._id)
              .eq("cycleDay", cycleDay),
          )
          .first();

        if (existing) {
          await ctx.db.patch(existing._id, {
            data: childData,
            dayKey: event.dayKey,
            occurredAt: event.occurredAt,
            updatedAt: Date.now(),
            deletedAt: undefined,
          });
          await ctx.db.patch(event._id, {
            deletedAt: Date.now(),
            updatedAt: Date.now(),
          });
        } else {
          await ctx.db.patch(event._id, {
            parentEventId: candidate._id,
            cycleDay,
            cycleLength:
              typeof candidate.cycleLength === "number" && candidate.cycleLength > 0
                ? Math.round(candidate.cycleLength)
                : INJECTION_CYCLE_LENGTH,
            data: childData,
            source: "migration",
            updatedAt: Date.now(),
          });
        }
      }

      migrated += 1;
    }

    return {
      scanned: legacyEffects.length,
      migrated,
      skipped,
      dryRun: Boolean(dryRun),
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
      .query("trackerEvents")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).gte("dayKey", startDayKey).lte("dayKey", dayKey),
      )
      .collect();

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

// ── Workout APIs ──────────────────────────────────────────────────────────────
// HealthKit-compatible workout storage, with user-supplied metadata fields

export const getWorkoutsForUser = query({
  args: {
    dayKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;

    const dayKey = args.dayKey;
    let workouts;
    if (dayKey) {
      workouts = await ctx.db
        .query("workouts")
        .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("dayKey", dayKey))
        .filter((q) => !q.eq(q.field("deletedAt"), undefined) === false)
        .order("desc")
        .take(args.limit ?? 50);
    } else {
      workouts = await ctx.db
        .query("workouts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .filter((q) => !q.eq(q.field("deletedAt"), undefined) === false)
        .order("desc")
        .take(args.limit ?? 50);
    }

    return workouts.map((w) => ({
      id: w._id,
      externalId: w.externalId,
      name: w.name,
      dayKey: w.dayKey,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSeconds: w.durationSeconds,
      activeEnergyKJ: w.healthKitData.activeEnergyBurnedKJ,
      avgHeartRate: w.healthKitData.avgHeartRate,
      maxHeartRate: w.healthKitData.maxHeartRate,
      minHeartRate: w.healthKitData.minHeartRate,
      userMetaUrl: w.userMeta.url,
      userMetaLugar: w.userMeta.lugar,
    }));
  },
});

export const getWorkoutDetail = query({
  args: {
    workoutId: v.id("workouts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId || workout.deletedAt) {
      return null;
    }

    return {
      id: workout._id,
      externalId: workout.externalId,
      name: workout.name,
      dayKey: workout.dayKey,
      startedAt: workout.startedAt,
      endedAt: workout.endedAt,
      durationSeconds: workout.durationSeconds,
      activeEnergyKJ: workout.healthKitData.activeEnergyBurnedKJ,
      avgHeartRate: workout.healthKitData.avgHeartRate,
      maxHeartRate: workout.healthKitData.maxHeartRate,
      minHeartRate: workout.healthKitData.minHeartRate,
      intensity: workout.healthKitData.intensity,
      temperature: workout.healthKitData.temperature,
      humidity: workout.healthKitData.humidity,
      userMetaUrl: workout.userMeta.url,
      userMetaLugar: workout.userMeta.lugar,
    };
  },
});

export const updateWorkoutUserMetadata = mutation({
  args: {
    workoutId: v.id("workouts"),
    url: v.optional(v.string()),
    lugar: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) throw new Error("Unauthorized");

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId || workout.deletedAt) {
      throw new Error("Workout not found");
    }

    await ctx.db.patch(args.workoutId, {
      userMeta: {
        url: args.url,
        lugar: args.lugar,
      },
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const deleteWorkout = mutation({
  args: {
    workoutId: v.id("workouts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) throw new Error("Unauthorized");

    const workout = await ctx.db.get(args.workoutId);
    if (!workout || workout.userId !== userId) {
      throw new Error("Workout not found");
    }

    // Soft delete
    await ctx.db.patch(args.workoutId, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});
