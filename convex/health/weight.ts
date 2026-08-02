import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  eventIsWeight,
  getUserHealthTrackers,
} from "./eventUtils";

export const listWeightHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 300));
    const { weightTracker } = await getUserHealthTrackers(ctx, userId);
    if (!weightTracker) return [];

    const events = await ctx.db
      .query("health_events")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", weightTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    return events
      .filter((event) => !event.deletedAt && eventIsWeight(event))
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          weight: data.weight as number,
          note: typeof data.note === "string" ? data.note : undefined,
        };
      });
  },
});
