import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import { toDayKey } from "../shared/dateUtils";
import { bumpWatermark } from "../sync/watermark";
import {
  eventIsMeasurements,
  eventIsHealthMeasurement,
  readMeasurementValues,
  readHealthMeasurementPayload,
  getMeasurementTrackerOrThrow,
  normalizeHealthMeasurementPayload,
  getUserHealthTrackers,
  measurementDataValidator,
  healthMeasurementTypeValidator,
  healthMeasurementValuesValidator,
} from "./eventUtils";

export const logMeasurements = mutation({
  args: {
    dayKey: v.string(),
    data: measurementDataValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const tracker = await ctx.db
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "measurement"))
      .first();

    if (!tracker) throw new Error("Activa mediciones en la configuración");

    const hasAnyValue = Object.values(args.data).some(
      (value) => typeof value === "number" && !Number.isNaN(value),
    );
    if (!hasAnyValue) throw new Error("Agrega al menos una medida");

    const now = Date.now();
    await ctx.db.insert("health_events", {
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
    await bumpWatermark(ctx, userId);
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

    await ctx.db.insert("health_events", {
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
    await bumpWatermark(ctx, userId);
  },
});

export const updateMeasurementEntry = mutation({
  args: {
    eventId: v.id("health_events"),
    data: measurementDataValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, data, note }) => {
    const userId = await requireAuth(ctx);

    const hasAnyValue = Object.values(data).some(
      (value) => typeof value === "number" && !Number.isNaN(value),
    );
    if (!hasAnyValue) throw new Error("Agrega al menos una medida");

    const event = await requireHealthEventOwner(ctx, userId, eventId);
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
    await bumpWatermark(ctx, userId);
  },
});

export const updateHealthMeasurement = mutation({
  args: {
    eventId: v.id("health_events"),
    type: healthMeasurementTypeValidator,
    occurredAt: v.number(),
    values: healthMeasurementValuesValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, type, occurredAt, values, note }) => {
    const userId = await requireAuth(ctx);
    const payload = normalizeHealthMeasurementPayload(type, values, note);

    const event = await requireHealthEventOwner(ctx, userId, eventId);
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
    await bumpWatermark(ctx, userId);
  },
});

export const deleteHealthMeasurement = mutation({
  args: {
    eventId: v.id("health_events"),
  },
  handler: async (ctx, { eventId }) => {
    const userId = await requireAuth(ctx);

    const event = await requireHealthEventOwner(ctx, userId, eventId);
    if (!eventIsHealthMeasurement(event)) {
      throw new Error("El evento no es una constante");
    }

    await ctx.db.patch(eventId, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, userId);
    return { deleted: true };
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
      .query("health_events")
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
      .query("health_events")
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
