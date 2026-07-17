import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireAuth, requireHealthEventOwner } from "../authHelpers";
import { ensureTracker } from "../shared/trackerUtils";
import { eventIsSteps, getUserHealthTrackers } from "./eventUtils";
import {
  validateStepsGoal,
  validateMonthKey,
  normalizeLegacyStepsConfig,
} from "../shared/monthlyGoalResolver";
import { bumpWatermark } from "../sync/watermark";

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
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de pasos primero");

    const now = Date.now();
    await ctx.db.insert("health_events", {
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
    await bumpWatermark(ctx, userId);
  },
});

export const setMonthlyStepsGoal = mutation({
  args: {
    monthKey: v.string(),
    dailyGoalSteps: v.number(),
  },
  handler: async (ctx, { monthKey, dailyGoalSteps }) => {
    const userId = await requireAuth(ctx);
    validateMonthKey(monthKey);
    const normalizedGoal = Math.round(dailyGoalSteps);
    validateStepsGoal(normalizedGoal);
    const now = Date.now();

    const tracker = await ctx.db
      .query("health_trackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "steps"))
      .first();

    if (!tracker) {
      await ensureTracker(ctx, userId, "steps", "Steps", true, {
        unit: "steps",
        defaultDailyGoalSteps: normalizedGoal,
        monthlyGoals: {
          [monthKey]: { goal: normalizedGoal, updatedAt: now },
        },
      });
      return { monthKey, dailyGoalSteps: normalizedGoal };
    }

    const rawConfig = (tracker.config ?? {}) as Record<string, unknown>;
    // Normalize legacy fields into canonical shape, preserving existing monthlyGoals
    const canonical = normalizeLegacyStepsConfig(rawConfig);

    const nextMonthlyGoals = { ...(canonical.monthlyGoals ?? {}) };
    nextMonthlyGoals[monthKey] = { goal: normalizedGoal, updatedAt: now };

    // Persist ONLY canonical fields — strip legacy fields
    const nextConfig: Record<string, unknown> = {
      unit: "steps",
      defaultDailyGoalSteps: canonical.defaultDailyGoalSteps ?? normalizedGoal,
      monthlyGoals: nextMonthlyGoals,
      // Preserve any non-legacy custom fields that may exist
      ...Object.fromEntries(
        Object.entries(rawConfig).filter(
          ([key]) => !["goalDaily", "monthlyGoalDailySteps", "monthlyGoals", "defaultDailyGoalSteps", "unit"].includes(key),
        ),
      ),
    };

    await ctx.db.patch(tracker._id, {
      enabled: true,
      config: nextConfig,
    });

    await bumpWatermark(ctx, userId);
    return { monthKey, dailyGoalSteps: normalizedGoal };
  },
});

export const listStepsHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const { stepsTracker } = await getUserHealthTrackers(ctx, userId);
    if (!stepsTracker) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 800));

    const events = await ctx.db
      .query("health_events")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", stepsTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    const filtered = events.filter((event) => !event.deletedAt && eventIsSteps(event));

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

export const updateStepsEntry = mutation({
  args: {
    eventId: v.id("health_events"),
    steps: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, steps, note }) => {
    const userId = await requireAuth(ctx);
    if (steps < 0) throw new Error("Los pasos no pueden ser negativos");

    const event = await requireHealthEventOwner(ctx, userId, eventId);
    if (!eventIsSteps(event)) {
      throw new Error("El evento no es de pasos");
    }

    const nextData = {
      entryType: "steps" as const,
      steps: Math.round(steps),
      ...(note?.trim() ? { note: note.trim() } : {}),
    };

    await ctx.db.patch(eventId, {
      data: nextData as any,
      updatedAt: Date.now(),
    });
    await bumpWatermark(ctx, userId);
  },
});
