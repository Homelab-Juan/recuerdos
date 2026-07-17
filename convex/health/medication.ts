import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import {
  eventIsInjection,
  readAnyInjectionPayload,
  readHealthSideEffects,
  getHealthSubtype,
  isObjectLike,
  upsertInjectionCycleDayEffects,
  getTrackersByType,
  getUserHealthTrackers,
  coerceMedication,
  sideEffectEntryValidator,
  SideEffectEntry,
} from "./eventUtils";
import {
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_EVENT_ROWS,
} from "../shared/constants";
import { addDays, dayDiff, toDayKey } from "../shared/dateUtils";
import { bumpWatermark } from "../sync/watermark";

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
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "medication"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de medicación primero");

    const now = Date.now();
    const normalizedCycleLength = INJECTION_CYCLE_LENGTH;

    const injectionEventId = await ctx.db.insert("health_events", {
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

    await bumpWatermark(ctx, userId);
    return { injectionEventId };
  },
});

export const logInjectionDayEffects = mutation({
  args: {
    injectionEventId: v.id("health_events"),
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

    await bumpWatermark(ctx, userId);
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
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "medication"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de medicación primero");

    const recentEvents = await ctx.db
      .query("health_events")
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

    await bumpWatermark(ctx, userId);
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

    const { medicationTracker } = await getUserHealthTrackers(ctx, userId);
    if (!medicationTracker) return null;

    const medicationConfig = (medicationTracker.config ?? {}) as Record<string, unknown>;
    const selectedMedication =
      typeof medicationConfig.selectedMedication === "string"
        ? coerceMedication(medicationConfig.selectedMedication)
        : "none";
    if (selectedMedication === "none" || medicationTracker.enabled === false) return null;

    const events = await ctx.db
      .query("health_events")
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
      .query("health_events")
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
    injectionEventId: v.id("health_events"),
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
      .query("health_events")
      .withIndex("by_user_parent", (q) =>
        q.eq("userId", userId).eq("parentEventId", injectionEventId),
      )
      .take(MAX_TRACKER_EVENT_ROWS);

    const childByDay = new Map<number, { eventId: Id<"health_events">; effects: SideEffectEntry[]; notes?: string }>();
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

export const updateInjectionEntry = mutation({
  args: {
    eventId: v.id("health_events"),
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

    const event = await requireHealthEventOwner(ctx, userId, eventId);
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
    await bumpWatermark(ctx, userId);
  },
});

export const deleteInjectionDayEffects = mutation({
  args: {
    injectionEventId: v.id("health_events"),
    cycleDay: v.number(),
  },
  handler: async (ctx, { injectionEventId, cycleDay }) => {
    const userId = await requireAuth(ctx);
    const normalizedCycleDay = Math.round(cycleDay);
    if (normalizedCycleDay < 1 || normalizedCycleDay > INJECTION_CYCLE_LENGTH) {
      throw new Error("cycleDay debe estar entre 1 y 7");
    }

    const injectionEvent = await requireHealthEventOwner(ctx, userId, injectionEventId);
    const injectionData = (injectionEvent.data ?? {}) as Record<string, unknown>;
    if (!readAnyInjectionPayload(injectionData)) {
      throw new Error("Evento de inyección inválido");
    }

    const childEvent = await ctx.db
      .query("health_events")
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

    await bumpWatermark(ctx, userId);
    return { deleted: true };
  },
});
