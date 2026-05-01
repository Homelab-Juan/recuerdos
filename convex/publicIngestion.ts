import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { httpAction, internalMutation } from "./_generated/server";
import { parseDayKey, toDayKey } from "./shared/dateUtils";
import {
    type WorkoutActiveEnergyData,
    type WorkoutHeartRateData,
    workoutActiveEnergyDataValidator,
    workoutHeartRateDataValidator,
} from "./shared/workoutData";

type ParsedPayload = {
  secret: string;
  timestampDayKey: string;
  originalTimestamp: string;
  stepsToday: number;
  weightToday: number;
  caloriesToday: number;
  steps: number[];
  weight: number[];
  calories: number[];
};

type HealthKitMeasure = {
  qty?: number;
  units?: string;
};

type WorkoutPayload = {
  id: string;
  name: string;
  start: string;
  end: string;
  duration: number;
  activeEnergyBurned?: HealthKitMeasure;
  activeEnergy?: WorkoutActiveEnergyData[];
  avgHeartRate?: HealthKitMeasure;
  maxHeartRate?: HealthKitMeasure;
  heartRate?: {
    avg?: HealthKitMeasure;
    max?: HealthKitMeasure;
    min?: HealthKitMeasure;
  };
  heartRateData?: WorkoutHeartRateData[];
  intensity?: HealthKitMeasure;
  temperature?: HealthKitMeasure;
  humidity?: HealthKitMeasure;
  metadata?: Record<string, any>;
};

type ParsedWorkoutsPayload = {
  workouts: WorkoutPayload[];
};

type TrackerEventData = NonNullable<Doc<"trackerEvents">["data"]>;
type IngestionEntryType = "steps" | "weight" | "calories";
type IngestionHealthData = Extract<TrackerEventData, { entryType: IngestionEntryType }>;

function extractSecretFromBody(decodedJson: string): string {
  try {
    const parsed = JSON.parse(decodedJson) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      const secret = typeof parsed.secret === "string" ? parsed.secret.trim() : "";
      if (secret) return secret;
    }
  } catch {}
  return "";
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function toMonthKey(dayKey: string): string {
  return dayKey.slice(0, 7);
}

function normalizeTimestampToDayKey(raw: string): string {
  const value = raw.trim();

  const ddmmyyyy = value.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (ddmmyyyy) {
    const [, day, month, year] = ddmmyyyy;
    const dayKey = `${year}-${month}-${day}`;
    const parsed = parseDayKey(dayKey);
    if (!Number.isNaN(parsed.getTime()) && toDayKey(parsed) === dayKey) {
      return dayKey;
    }
    throw new Error("timestamp_invalid");
  }

  const yyyymmdd = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (yyyymmdd) {
    const dayKey = value;
    const parsed = parseDayKey(dayKey);
    if (!Number.isNaN(parsed.getTime()) && toDayKey(parsed) === dayKey) {
      return dayKey;
    }
  }

  throw new Error("timestamp_invalid");
}

function parseNumericField(value: unknown, field: string, options?: { emptyAsZero?: boolean }): number {
  const emptyAsZero = options?.emptyAsZero ?? false;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${field}_invalid`);
    return value;
  }

  if (value === null || value === undefined) {
    if (emptyAsZero) return 0;
    throw new Error(`${field}_invalid`);
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      if (emptyAsZero) return 0;
      throw new Error(`${field}_invalid`);
    }
    const parsed = Number.parseFloat(trimmed.replace(/,/g, "."));
    if (!Number.isFinite(parsed)) throw new Error(`${field}_invalid`);
    return parsed;
  }
  throw new Error(`${field}_invalid`);
}

function parseNumericArray(value: unknown, field: string): number[] {
  // Handle string representation of arrays (e.g., "[]" or "[1,2,3]")
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "[]" || trimmed === "" || trimmed.length === 0) {
      return [];
    }
    try {
      value = JSON.parse(trimmed);
    } catch {
      throw new Error(`${field}_invalid`);
    }
  }

  if (!Array.isArray(value)) throw new Error(`${field}_invalid`);
  return value.map((entry, idx) => parseNumericField(entry, `${field}_${idx}`));
}

function roundWeight(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function decodeBase64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function extractBase64Payload(bodyText: string, contentTypeHeader: string | null): string {
  const body = bodyText.trim();
  if (!body) throw new Error("payload_missing");

  const isJson = (contentTypeHeader ?? "").includes("application/json");
  
  // Try to parse as JSON if content-type suggests it
  if (isJson) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (parsed && typeof parsed === "object") {
        const candidate = (parsed as Record<string, unknown>).payloadBase64
          ?? (parsed as Record<string, unknown>).payload
          ?? (parsed as Record<string, unknown>).data;

        if (typeof candidate === "string" && candidate.trim().length > 0) {
          return candidate.trim();
        }
      }
    } catch {
      // If JSON parsing fails, treat body as raw base64
    }
  }

  // If not JSON or JSON parsing failed, treat body as base64 directly
  return body;
}

function parseDecodedPayload(decodedJson: string): ParsedPayload {
  const value = JSON.parse(decodedJson) as unknown;
  if (!value || typeof value !== "object") {
    throw new Error("json_invalid");
  }

  const payload = value as Record<string, unknown>;
  const secret = typeof payload.secret === "string" ? payload.secret.trim() : "";
  if (!secret) throw new Error("secret_missing");

  if (typeof payload.timestamp !== "string") throw new Error("timestamp_missing");

  const timestampDayKey = normalizeTimestampToDayKey(payload.timestamp);
  const stepsToday = Math.round(
    parseNumericField(payload.steps_today, "steps_today", { emptyAsZero: true }),
  );
  const weightToday = roundWeight(
    parseNumericField(payload.weight_today, "weight_today", { emptyAsZero: true }),
  );
  const caloriesToday = Math.round(
    parseNumericField(payload.calories_today, "calories_today", { emptyAsZero: true }),
  );
  const steps = parseNumericArray(payload.steps, "steps").map((entry) => Math.round(entry));
  const weight = parseNumericArray(payload.weight, "weight").map((entry) => roundWeight(entry));
  const calories = parseNumericArray(payload.calories, "calories").map((entry) => Math.round(entry));

  if (stepsToday < 0) throw new Error("steps_today_invalid");
  if (weightToday < 0) throw new Error("weight_today_invalid");
  if (caloriesToday < 0) throw new Error("calories_today_invalid");

  return {
    secret,
    timestampDayKey,
    originalTimestamp: payload.timestamp,
    stepsToday,
    weightToday,
    caloriesToday,
    steps,
    weight,
    calories,
  };
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function ensureTracker(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: "steps" | "weight" | "calories",
): Promise<Id<"userTrackers">> {
  const tracker = await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .first();

  if (tracker) {
    if (!tracker.enabled) {
      await ctx.db.patch(tracker._id, { enabled: true, archivedAt: undefined });
    }
    return tracker._id;
  }

  const existing = await ctx.db
    .query("userTrackers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();

  return await ctx.db.insert("userTrackers", {
    userId,
    type,
    name: type === "weight" ? "Weight" : type === "steps" ? "Steps" : "Calories",
    enabled: true,
    sortOrder: existing.length,
    config:
      type === "weight"
        ? { unit: "kg" }
        : type === "steps"
          ? { unit: "steps", goalDaily: 10000, monthlyGoalDailySteps: 10000 }
          : { unit: "cal" },
  });
}

async function upsertDayEvent(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    trackerId: Id<"userTrackers">;
    trackerType: "steps" | "weight" | "calories";
    dayKey: string;
    occurredAt: number;
    data: IngestionHealthData;
    source: string;
  },
) {
  const candidates = await ctx.db
    .query("trackerEvents")
    .withIndex("by_user_tracker_day", (q) =>
      q.eq("userId", args.userId).eq("trackerId", args.trackerId).eq("dayKey", args.dayKey),
    )
    .collect();

  const matching = candidates
    .filter((event: Doc<"trackerEvents">) => {
      if (event.deletedAt) return false;
      const eventData = event.data;
      if (!eventData || !("entryType" in eventData)) return false;
      return eventData.entryType === args.data.entryType;
    })
    .sort((a: Doc<"trackerEvents">, b: Doc<"trackerEvents">) => b.occurredAt - a.occurredAt);

  const now = Date.now();
  if (matching.length > 0) {
    await ctx.db.patch(matching[0]._id, {
      occurredAt: args.occurredAt,
      data: args.data,
      source: args.source,
      updatedAt: now,
      deletedAt: undefined,
    });
    return;
  }

  await ctx.db.insert("trackerEvents", {
    userId: args.userId,
    trackerId: args.trackerId,
    trackerType: args.trackerType,
    occurredAt: args.occurredAt,
    dayKey: args.dayKey,
    data: args.data,
    source: args.source,
    createdAt: now,
    updatedAt: now,
  });
}

function utcNoonTimestamp(dayKey: string): number {
  const parsed = parseDayKey(dayKey);
  return parsed.getTime();
}

function dayKeyInMonth(year: number, monthIndex: number, day: number): string {
  const date = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0, 0));
  return toDayKey(date);
}

export const ingestHealthPayloadInternal = internalMutation({
  args: {
    secret: v.string(),
    timestampDayKey: v.string(),
    originalTimestamp: v.string(),
    stepsToday: v.number(),
    weightToday: v.number(),
    caloriesToday: v.number(),
    steps: v.array(v.number()),
    weight: v.array(v.number()),
    calories: v.array(v.number()),
    requestHash: v.string(),
  },
  handler: async (ctx, args) => {
    const secretDoc = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_secret", (q) => q.eq("secret", args.secret))
      .first();

    if (!secretDoc) {
      return { ok: false, code: "invalid_secret", message: "Secret inválido" };
    }

    const now = Date.now();
    const duplicate = await ctx.db
      .query("ingestionRequestLogs")
      .withIndex("by_user_hash", (q) =>
        q.eq("userId", secretDoc.userId).eq("requestHash", args.requestHash),
      )
      .first();

    if (duplicate) {
      return {
        ok: false,
        code: "replayed_payload",
        message: "Payload repetido detectado",
      };
    }

    if (args.stepsToday < 0 || args.weightToday < 0) {
      return { ok: false, code: "validation_failed", message: "Valores de hoy inválidos" };
    }
    if (args.caloriesToday < 0) {
      return { ok: false, code: "validation_failed", message: "Calorías de hoy inválidas" };
    }

    const referenceDate = parseDayKey(args.timestampDayKey);
    if (Number.isNaN(referenceDate.getTime())) {
      return { ok: false, code: "validation_failed", message: "Timestamp inválido" };
    }

    const maxFutureMs = 36 * 60 * 60 * 1000;
    const maxPastMs = 400 * 24 * 60 * 60 * 1000;
    if (referenceDate.getTime() > now + maxFutureMs || referenceDate.getTime() < now - maxPastMs) {
      return {
        ok: false,
        code: "timestamp_out_of_range",
        message: "Timestamp fuera de rango permitido",
      };
    }

    const userId = secretDoc.userId;
    const weightTrackerId = await ensureTracker(ctx, userId, "weight");
    const stepsTrackerId = await ensureTracker(ctx, userId, "steps");
    const caloriesTrackerId = await ensureTracker(ctx, userId, "calories");

    const year = referenceDate.getUTCFullYear();
    const monthIndex = referenceDate.getUTCMonth();
    const referenceDay = referenceDate.getUTCDate();
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0, 12, 0, 0, 0)).getUTCDate();

    let stepsWritten = 0;
    let weightWritten = 0;
    let caloriesWritten = 0;

    const maxHistoricEntries = Math.min(daysInMonth, 31);

    for (let i = 0; i < Math.min(args.steps.length, maxHistoricEntries); i += 1) {
      const day = i + 1;
      if (day >= referenceDay) continue;
      const stepsValue = Math.round(args.steps[i]);
      if (!Number.isFinite(stepsValue) || stepsValue < 0 || stepsValue > 250000) continue;

      const dayKey = dayKeyInMonth(year, monthIndex, day);
      await upsertDayEvent(ctx, {
        userId,
        trackerId: stepsTrackerId,
        trackerType: "steps",
        dayKey,
        occurredAt: utcNoonTimestamp(dayKey),
        data: { entryType: "steps", steps: stepsValue, sourceDetail: "external_ingestion" },
        source: "external_ingestion",
      });
      stepsWritten += 1;
    }

    for (let i = 0; i < Math.min(args.weight.length, maxHistoricEntries); i += 1) {
      const day = i + 1;
      if (day >= referenceDay) continue;
      const weightValue = args.weight[i];
      if (!Number.isFinite(weightValue) || weightValue < 0 || weightValue > 500) continue;
      if (weightValue === 0) continue;

      const dayKey = dayKeyInMonth(year, monthIndex, day);
      await upsertDayEvent(ctx, {
        userId,
        trackerId: weightTrackerId,
        trackerType: "weight",
        dayKey,
        occurredAt: utcNoonTimestamp(dayKey),
        data: { entryType: "weight", weight: weightValue, sourceDetail: "external_ingestion" },
        source: "external_ingestion",
      });
      weightWritten += 1;
    }

    for (let i = 0; i < Math.min(args.calories.length, maxHistoricEntries); i += 1) {
      const day = i + 1;
      if (day >= referenceDay) continue;
      const caloriesValue = Math.round(args.calories[i]);
      if (!Number.isFinite(caloriesValue) || caloriesValue < 0 || caloriesValue > 100000) continue;

      const dayKey = dayKeyInMonth(year, monthIndex, day);
      await upsertDayEvent(ctx, {
        userId,
        trackerId: caloriesTrackerId,
        trackerType: "calories",
        dayKey,
        occurredAt: utcNoonTimestamp(dayKey),
        data: { entryType: "calories", calories: caloriesValue, sourceDetail: "external_ingestion" },
        source: "external_ingestion",
      });
      caloriesWritten += 1;
    }

    await upsertDayEvent(ctx, {
      userId,
      trackerId: stepsTrackerId,
      trackerType: "steps",
      dayKey: args.timestampDayKey,
      occurredAt: now,
      data: { entryType: "steps", steps: Math.round(args.stepsToday), sourceDetail: "external_ingestion" },
      source: "external_ingestion",
    });
    stepsWritten += 1;

    if (args.weightToday > 0 && args.weightToday <= 500) {
      await upsertDayEvent(ctx, {
        userId,
        trackerId: weightTrackerId,
        trackerType: "weight",
        dayKey: args.timestampDayKey,
        occurredAt: now,
        data: { entryType: "weight", weight: args.weightToday, sourceDetail: "external_ingestion" },
        source: "external_ingestion",
      });
      weightWritten += 1;
    }

    if (args.caloriesToday >= 0 && args.caloriesToday <= 100000) {
      await upsertDayEvent(ctx, {
        userId,
        trackerId: caloriesTrackerId,
        trackerType: "calories",
        dayKey: args.timestampDayKey,
        occurredAt: now,
        data: {
          entryType: "calories",
          calories: Math.round(args.caloriesToday),
          sourceDetail: "external_ingestion",
        },
        source: "external_ingestion",
      });
      caloriesWritten += 1;
    }

    await ctx.db.patch(secretDoc._id, { lastUsedAt: now });
    await ctx.db.patch(weightTrackerId, { lastEventAt: now });
    await ctx.db.patch(stepsTrackerId, { lastEventAt: now });
    await ctx.db.patch(caloriesTrackerId, { lastEventAt: now });

    await ctx.db.insert("ingestionRequestLogs", {
      userId,
      requestHash: args.requestHash,
      monthKey: toMonthKey(args.timestampDayKey),
      receivedAt: now,
      source: "public_http",
    });

    return {
      ok: true,
      code: "ingested",
      message: "Datos recibidos",
      summary: {
        monthKey: toMonthKey(args.timestampDayKey),
        timestamp: args.originalTimestamp,
        stepsWritten,
        weightWritten,
        caloriesWritten,
      },
    };
  },
});

export const ingestHealthHttp = httpAction(async (ctx, request) => {
  if (request.method !== "POST") {
    return jsonResponse(405, {
      ok: false,
      code: "method_not_allowed",
      message: "Usa POST",
    });
  }

  try {
    const bodyText = await request.text();
    const payloadBase64 = extractBase64Payload(bodyText, request.headers.get("content-type"));
    const decodedJson = decodeBase64ToUtf8(payloadBase64);
    const parsed = parseDecodedPayload(decodedJson);
    const requestHash = await sha256(decodedJson);

    const result = await ctx.runMutation(internal.publicIngestion.ingestHealthPayloadInternal, {
      secret: parsed.secret,
      timestampDayKey: parsed.timestampDayKey,
      originalTimestamp: parsed.originalTimestamp,
      stepsToday: parsed.stepsToday,
      weightToday: parsed.weightToday,
      caloriesToday: parsed.caloriesToday,
      steps: parsed.steps,
      weight: parsed.weight,
      calories: parsed.calories,
      requestHash,
    });

    if (!result.ok) {
      const status = result.code === "invalid_secret" ? 401 : result.code === "replayed_payload" ? 409 : 400;
      return jsonResponse(status, result);
    }

    return jsonResponse(200, result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid_request";
    return jsonResponse(400, {
      ok: false,
      code: "invalid_request",
      message,
    });
  }
});

// ───────────────────────────────────────────────────────────────────────────────
// Workout Ingestion (Apple HealthKit bypass until HealthKit integration is available)
// ───────────────────────────────────────────────────────────────────────────────

function parseWorkoutsDecodedPayload(decodedJson: string): ParsedWorkoutsPayload {
  const value = JSON.parse(decodedJson) as unknown;
  if (!value || typeof value !== "object") {
    throw new Error("json_invalid");
  }

  const payload = value as Record<string, unknown>;
  const data = payload.data as Record<string, unknown> | undefined;
  if (!Array.isArray(data?.workouts)) {
    throw new Error("workouts_missing");
  }

  const workoutsRaw = data.workouts as unknown[];

  const workouts: WorkoutPayload[] = [];
  for (const item of workoutsRaw) {
    if (!item || typeof item !== "object") continue;

    const w = item as Record<string, unknown>;
    const id = typeof w.id === "string" ? w.id.trim() : "";
    const name = typeof w.name === "string" ? w.name.trim() : "";
    const start = typeof w.start === "string" ? w.start.trim() : "";
    const end = typeof w.end === "string" ? w.end.trim() : "";
    const duration = typeof w.duration === "number" ? w.duration : 0;

    if (!id || !name || !start || !end || duration <= 0) continue;

    workouts.push({
      id,
      name,
      start,
      end,
      duration,
      activeEnergyBurned: w.activeEnergyBurned as HealthKitMeasure | undefined,
      activeEnergy: w.activeEnergy as WorkoutActiveEnergyData[] | undefined,
      avgHeartRate: w.avgHeartRate as HealthKitMeasure | undefined,
      maxHeartRate: w.maxHeartRate as HealthKitMeasure | undefined,
      heartRate: w.heartRate as
        | {
            avg?: HealthKitMeasure;
            max?: HealthKitMeasure;
            min?: HealthKitMeasure;
          }
        | undefined,
      heartRateData: w.heartRateData as WorkoutHeartRateData[] | undefined,
      intensity: w.intensity as HealthKitMeasure | undefined,
      temperature: w.temperature as HealthKitMeasure | undefined,
      humidity: w.humidity as HealthKitMeasure | undefined,
      metadata:
        w.metadata && typeof w.metadata === "object" && !Array.isArray(w.metadata)
          ? (w.metadata as Record<string, any>)
          : undefined,
    });
  }

  return { workouts };
}

function extractNumericValue(measure: HealthKitMeasure | undefined): number | undefined {
  if (!measure) return undefined;
  const qty = measure.qty;
  if (typeof qty === "number" && Number.isFinite(qty) && qty >= 0) {
    return qty;
  }
  return undefined;
}

export const ingestWorkoutPayloadInternal = internalMutation({
  args: {
    secret: v.string(),
    workouts: v.array(
      v.object({
        id: v.string(),
        name: v.string(),
        start: v.string(),
        end: v.string(),
        duration: v.float64(),
        activeEnergyBurned: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        avgHeartRate: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        maxHeartRate: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        heartRate: v.optional(
          v.object({
            avg: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
            max: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
            min: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
          }),
        ),
        intensity: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        temperature: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        humidity: v.optional(v.object({ qty: v.optional(v.float64()), units: v.optional(v.string()) })),
        heartRateData: v.optional(v.array(workoutHeartRateDataValidator)),
        activeEnergy: v.optional(v.array(workoutActiveEnergyDataValidator)),
        metadata: v.optional(v.record(v.string(), v.any())),
      }),
    ),
    requestHash: v.string(),
  },
  handler: async (ctx, args) => {
    const secretDoc = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_secret", (q) => q.eq("secret", args.secret))
      .first();

    if (!secretDoc) {
      return { ok: false, code: "invalid_secret", message: "Secret inválido" };
    }

    const now = Date.now();
    const duplicate = await ctx.db
      .query("ingestionRequestLogs")
      .withIndex("by_user_hash", (q) =>
        q.eq("userId", secretDoc.userId).eq("requestHash", args.requestHash),
      )
      .first();

    if (duplicate) {
      return {
        ok: false,
        code: "replayed_payload",
        message: "Payload repetido detectado",
      };
    }

    const userId = secretDoc.userId;
    let workoutsIngestedCount = 0;
    let workoutsSkippedCount = 0;

    for (const workout of args.workouts) {
      // Skip "Interior Caminar" workouts
      if (workout.name === "Interior Caminar") {
        workoutsSkippedCount += 1;
        continue;
      }

      try {
        // Parse start time to get dayKey
        const startDate = new Date(workout.start);
        if (Number.isNaN(startDate.getTime())) {
          workoutsSkippedCount += 1;
          continue;
        }

        const dayKey = toDayKey(startDate);
        const startedAt = startDate.getTime();
        const endedAt = new Date(workout.end).getTime();

        // Check for existing workout with same externalId (upsert)
        const existing = await ctx.db
          .query("workouts")
          .withIndex("by_user_externalId", (q) =>
            q.eq("userId", userId).eq("externalId", workout.id),
          )
          .first();

        const healthKitData = {
          activeEnergyBurnedKJ: extractNumericValue(workout.activeEnergyBurned),
          avgHeartRate: extractNumericValue(workout.avgHeartRate),
          maxHeartRate: extractNumericValue(workout.maxHeartRate),
          minHeartRate: extractNumericValue(workout.heartRate?.min),
          intensity: extractNumericValue(workout.intensity),
          temperature: extractNumericValue(workout.temperature),
          humidity: extractNumericValue(workout.humidity),
          heartRateData: workout.heartRateData,
          activeEnergyData: workout.activeEnergy,
        };

        const userMeta = {
          url: undefined,
          lugar: undefined,
        };

        if (existing) {
          // Upsert: preserve user metadata, update healthKit data
          await ctx.db.patch(existing._id, {
            startedAt,
            endedAt,
            durationSeconds: workout.duration,
            dayKey,
            healthKitData,
            source: "public_ingestion",
            updatedAt: now,
            deletedAt: undefined,
          });
        } else {
          // Insert new workout
          await ctx.db.insert("workouts", {
            userId,
            externalId: workout.id,
            dayKey,
            startedAt,
            endedAt,
            durationSeconds: workout.duration,
            name: workout.name,
            healthKitData,
            userMeta,
            source: "public_ingestion",
            createdAt: now,
            updatedAt: now,
          });
        }

        workoutsIngestedCount += 1;
      } catch {
        workoutsSkippedCount += 1;
      }
    }

    await ctx.db.patch(secretDoc._id, { lastUsedAt: now });

    await ctx.db.insert("ingestionRequestLogs", {
      userId,
      requestHash: args.requestHash,
      monthKey: toMonthKey(toDayKey(new Date())),
      receivedAt: now,
      source: "public_http_workouts",
    });

    return {
      ok: true,
      code: "ingested",
      message: "Entrenamientos recibidos",
      summary: {
        ingestedCount: workoutsIngestedCount,
        skippedCount: workoutsSkippedCount,
      },
    };
  },
});

export const ingestWorkoutHttp = httpAction(async (ctx, request) => {
  if (request.method !== "POST") {
    return jsonResponse(405, {
      ok: false,
      code: "method_not_allowed",
      message: "Usa POST",
    });
  }

  try {
    const bodyText = await request.text();
    const payloadBase64 = extractBase64Payload(bodyText, request.headers.get("content-type"));
    const decodedJson = decodeBase64ToUtf8(payloadBase64);
    const parsed = parseWorkoutsDecodedPayload(decodedJson);
    const requestHash = await sha256(decodedJson);

    // Extract secret from decoded JSON body
    const secret = extractSecretFromBody(decodedJson);
    if (!secret) {
      return jsonResponse(401, {
        ok: false,
        code: "missing_secret",
        message: "Secret es requerido en el cuerpo",
      });
    }

    // Workout payloads are passed through directly - no transformation needed
    const result = await ctx.runMutation(internal.publicIngestion.ingestWorkoutPayloadInternal, {
      secret: secret.trim(),
      workouts: parsed.workouts,
      requestHash,
    });

    if (!result.ok) {
      const status = result.code === "invalid_secret" ? 401 : result.code === "replayed_payload" ? 409 : 400;
      return jsonResponse(status, result);
    }

    return jsonResponse(200, result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid_request";
    return jsonResponse(400, {
      ok: false,
      code: "invalid_request",
      message,
    });
  }
});
