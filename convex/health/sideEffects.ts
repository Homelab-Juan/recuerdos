import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import {
  eventToSideEffectRow,
  readAnySideEffects,
  sanitizeSideEffects,
  getUserHealthTrackers,
  getTrackersByType,
  coerceMedication,
  sideEffectEntryValidator,
  SIDE_EFFECT_OPTIONS,
  HistorySideEffectRow,
  getHealthSubtype,
} from "./eventUtils";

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
      .query("health_events")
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

export const updateSideEffectsEntry = mutation({
  args: {
    eventId: v.id("health_events"),
    sideEffects: v.array(sideEffectEntryValidator),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, sideEffects, notes }) => {
    const userId = await requireAuth(ctx);

    const event = await requireHealthEventOwner(ctx, userId, eventId);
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
