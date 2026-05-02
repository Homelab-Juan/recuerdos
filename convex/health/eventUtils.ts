import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  addDays,
  parseDayKey,
  toDayKey,
  mergeOccurredAtWithDayKey,
} from "../shared/dateUtils";

export const MEDICATION_OPTIONS = [
  "mounjaro",
  "ozempic",
  "wegovy",
  "zepbound",
  "semaglutide",
  "tirzepatide",
  "none",
] as const;

export const SIDE_EFFECT_OPTIONS = [
  "nausea",
  "fatigue",
  "headache",
  "constipation",
  "diarrhea",
  "bloating",
  "none",
] as const;

export const INJECTION_CYCLE_LENGTH = 7;
export const MAX_TRACKER_ROWS = 100;
export const MAX_TRACKER_EVENT_ROWS = 300;

export const MEASUREMENT_FIELDS = [
  "body_fat",
  "waist",
  "hips",
  "chest",
  "arms",
  "thighs",
  "calves",
  "neck",
] as const;

export type MedicationOption = (typeof MEDICATION_OPTIONS)[number];
export type TrackerType = "weight" | "steps" | "calories" | "medication" | "measurement";

export type TrackerDoc = Doc<"userTrackers">;

export type SideEffectEntry = {
  effect: string;
  severity?: number;
};

export type HistorySideEffectRow = {
  eventId: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  sideEffects: SideEffectEntry[];
  notes?: string;
  cycleDay?: number;
  parentEventId?: Id<"trackerEvents">;
  source: "injection_cycle";
};

export type InjectionPayload = {
  medication: string;
  doseMg: number;
  site: string;
  cycleLength: number;
};

export type HealthMeasurementType = "blood_pressure" | "glucose";

export type HealthMeasurementValues = {
  systolic?: number;
  diastolic?: number;
  glucose?: number;
};

export type HealthMeasurementPayload = {
  type: HealthMeasurementType;
  values: HealthMeasurementValues;
  unit: string;
  note?: string;
};

export const HEALTH_MEASUREMENT_DEFS = {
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

export { isObjectLike };

export function getHealthSubtype(data: Record<string, unknown>): string | null {
  if (data.entryType !== "health") return null;
  return typeof data.subType === "string" ? data.subType : null;
}

export function readInjectionPayload(data: Record<string, unknown>): InjectionPayload | null {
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

export function readAnyInjectionPayload(data: Record<string, unknown>): InjectionPayload | null {
  return readInjectionPayload(data) ?? readLegacyInjectionPayload(data);
}

export function isHealthMeasurementType(value: unknown): value is HealthMeasurementType {
  return value === "blood_pressure" || value === "glucose";
}

export function readHealthMeasurementValues(value: unknown): HealthMeasurementValues {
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

export function normalizeHealthMeasurementPayload(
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

export function readHealthMeasurementPayload(data: Record<string, unknown>): HealthMeasurementPayload | null {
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

export function readHealthSideEffects(data: Record<string, unknown>): SideEffectEntry[] {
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

export { readLegacySideEffects };

export function readAnySideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  const modern = readHealthSideEffects(data);
  if (modern.length > 0) return modern;
  return readLegacySideEffects(data);
}

function readCycleOnlySideEffects(data: Record<string, unknown>): SideEffectEntry[] {
  return readHealthSideEffects(data);
}

export function sanitizeSideEffects(input: SideEffectEntry[]): SideEffectEntry[] {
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

export function readEffectNotes(data: Record<string, unknown>): string | undefined {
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

export function coerceMedication(value: string): MedicationOption {
  if ((MEDICATION_OPTIONS as readonly string[]).includes(value)) {
    return value as MedicationOption;
  }
  return "none";
}

export function estimateGoalDayKey(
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

export async function getTrackersByType(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Record<TrackerType, TrackerDoc | null>> {
  const trackers = await ctx.db
    .query("userTrackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_TRACKER_ROWS);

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

export async function getLatestWeightForTracker(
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

export async function getLatestStepsForTracker(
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

export const measurementDataValidator = v.object({
  body_fat: v.optional(v.number()),
  waist: v.optional(v.number()),
  hips: v.optional(v.number()),
  chest: v.optional(v.number()),
  arms: v.optional(v.number()),
  thighs: v.optional(v.number()),
  calves: v.optional(v.number()),
  neck: v.optional(v.number()),
});

export const healthMeasurementTypeValidator = v.union(
  v.literal("blood_pressure"),
  v.literal("glucose"),
);

export const healthMeasurementValuesValidator = v.object({
  systolic: v.optional(v.number()),
  diastolic: v.optional(v.number()),
  glucose: v.optional(v.number()),
});

export const sideEffectEntryValidator = v.object({
  effect: v.string(),
  severity: v.optional(v.number()),
});

export async function upsertInjectionCycleDayEffects(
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
  } satisfies {
    entryType: "health";
    subType: "injection_day_effects";
    payload: {
      sideEffects: SideEffectEntry[];
      notes?: string;
    };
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

export async function getUserHealthTrackers(ctx: QueryCtx, userId: Id<"users">) {
  const trackers = await getTrackersByType(ctx, userId);
  return {
    weightTracker: trackers.weight,
    stepsTracker: trackers.steps,
    caloriesTracker: trackers.calories,
    medicationTracker: trackers.medication,
    measurementTracker: trackers.measurement,
  };
}

export function eventIsWeight(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "weight" && data.entryType === "weight";
}

export function eventIsSteps(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "steps" && data.entryType === "steps";
}

export function eventIsMeasurements(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "measurement" && data.entryType === "measurements";
}

export function eventIsHealthMeasurement(event: Doc<"trackerEvents">): boolean {
  const data = (event.data ?? {}) as Record<string, unknown>;
  return event.trackerType === "measurement" && readHealthMeasurementPayload(data) !== null;
}

export function eventIsInjection(event: Doc<"trackerEvents">): boolean {
  if (event.trackerType !== "medication" || event.parentEventId) return false;
  const data = (event.data ?? {}) as Record<string, unknown>;
  return readAnyInjectionPayload(data) !== null;
}

export function readMeasurementValues(data: Record<string, unknown>): Record<string, number> {
  const payload: Record<string, number> = {};
  for (const field of MEASUREMENT_FIELDS) {
    const value = data[field];
    if (typeof value === "number" && !Number.isNaN(value)) {
      payload[field] = value;
    }
  }
  return payload;
}

export async function getMeasurementTrackerOrThrow(ctx: MutationCtx, userId: Id<"users">) {
  const tracker = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "measurement"))
    .first();

  if (!tracker) throw new Error("Activa mediciones en la configuración");
  return tracker;
}

export function eventToSideEffectRow(event: Doc<"trackerEvents">): HistorySideEffectRow | null {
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
