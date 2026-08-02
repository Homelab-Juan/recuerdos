import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  eventIsMeasurements,
  eventIsHealthMeasurement,
  readMeasurementValues,
  readHealthMeasurementPayload,
  getUserHealthTrackers,
} from "./eventUtils";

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
