import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import { getUserHealthTrackers } from "./eventUtils";
import { eventIsSteps } from "./eventUtils";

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
