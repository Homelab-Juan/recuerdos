import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  readHealthMeasurementPayload,
  readLegacySideEffects,
  readAnyInjectionPayload,
  sanitizeSideEffects,
  getHealthSubtype,
  getUserHealthTrackers,
} from "./eventUtils";
import {
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_EVENT_ROWS,
} from "../shared/constants";
import { toDayKey, dayDiff } from "../shared/dateUtils";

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
      .query("health_events")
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
    const trackers = await ctx.db
      .query("userTrackers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_TRACKER_EVENT_ROWS);
    
    const medicationTracker = trackers.find((t) => t.type === "medication" && !t.archivedAt);
    if (!medicationTracker) {
      return { scanned: 0, migrated: 0, skipped: 0 };
    }

    const safeLimit = Math.max(10, Math.min(limit ?? 300, 1000));
    const events = await ctx.db
      .query("health_events")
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
            : INJECTION_CYCLE_LENGTH;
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
          .query("health_events")
          .withIndex("by_user_parent_cycleDay", (q) =>
            q
              .eq("userId", userId)
              .eq("parentEventId", candidate._id)
              .eq("cycleDay", cycleDay),
          )
          .first();

        if (existing) {
          await ctx.db.patch(existing._id, {
            data: childData as any,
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
            data: childData as any,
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

export const migrateTrackerEventsToHealthEvents = mutation({
  args: {
    dryRun: v.optional(v.boolean()),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, { dryRun, batchSize }) => {
    const userId = await requireAuth(ctx);
    const safeBatch = Math.max(50, Math.min(batchSize ?? 300, 1000));

    const existing = await ctx.db
      .query("health_events")
      .withIndex("by_user_day", (q) => q.eq("userId", userId))
      .take(1);

    if (existing.length > 0) {
      return { scanned: 0, migrated: 0, skipped: 0, note: "already_migrated" };
    }

    const oldEvents = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_day", (q) => q.eq("userId", userId))
      .take(safeBatch);

    if (dryRun) {
      return { scanned: oldEvents.length, migrated: 0, skipped: 0, dryRun: true };
    }

    let migrated = 0;
    for (const event of oldEvents) {
      if (event.deletedAt) continue;
      await ctx.db.insert("health_events", {
        userId: event.userId,
        trackerId: event.trackerId,
        trackerType: event.trackerType,
        occurredAt: event.occurredAt,
        dayKey: event.dayKey,
        parentEventId: event.parentEventId as any,
        cycleDay: event.cycleDay,
        cycleLength: event.cycleLength,
        data: event.data,
        source: event.source,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
      });
      migrated += 1;
    }

    return { scanned: oldEvents.length, migrated, skipped: oldEvents.length - migrated };
  },
});
