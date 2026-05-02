import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import { mergeOccurredAtWithDayKey, isValidDayKey, dayDiff } from "../shared/dateUtils";
import {
  eventIsInjection,
  readAnyInjectionPayload,
  getHealthSubtype,
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_EVENT_ROWS,
  MEDICATION_OPTIONS,
  SIDE_EFFECT_OPTIONS,
  MEASUREMENT_FIELDS,
} from "./eventUtils";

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
    const event = await requireHealthEventOwner(ctx, userId, eventId);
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
        .take(MAX_TRACKER_EVENT_ROWS);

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

      const parent = await requireHealthEventOwner(ctx, userId, event.parentEventId);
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

export const deleteHistoryEntry = mutation({
  args: {
    eventId: v.id("trackerEvents"),
  },
  handler: async (ctx, { eventId }) => {
    const userId = await requireAuth(ctx);
    const now = Date.now();

    const event = await requireHealthEventOwner(ctx, userId, eventId);
    const data = (event.data ?? {}) as Record<string, unknown>;
    const isInjection = !event.parentEventId && readAnyInjectionPayload(data) !== null;

    if (isInjection) {
      const children = await ctx.db
        .query("trackerEvents")
        .withIndex("by_user_parent", (q) => q.eq("userId", userId).eq("parentEventId", eventId))
        .take(MAX_TRACKER_EVENT_ROWS);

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
