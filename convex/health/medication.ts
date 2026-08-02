import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import {
  readAnyInjectionPayload,
  readHealthSideEffects,
  getHealthSubtype,
  getTrackersByType,
  coerceMedication,
  type SideEffectEntry,
} from "./eventUtils";
import {
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_EVENT_ROWS,
} from "../shared/constants";
import { addDays, dayDiff, toDayKey } from "../shared/dateUtils";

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
      .query("health_events")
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
          .query("health_events")
          .withIndex("by_user_parent", (q) =>
            q.eq("userId", userId).eq("parentEventId", injection._id),
          )
          .take(MAX_TRACKER_EVENT_ROWS);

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
