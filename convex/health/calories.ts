import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import { getUserHealthTrackers } from "./eventUtils";

export const listCaloriesHistory = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const { caloriesTracker } = await getUserHealthTrackers(ctx, userId);
    if (!caloriesTracker) return [];

    const safeLimit = Math.max(10, Math.min(limit ?? 120, 300));

    const events = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", caloriesTracker._id),
      )
      .order("desc")
      .take(safeLimit * 2);

    return events
      .filter((event) => {
        if (event.deletedAt) return false;
        const data = (event.data ?? {}) as Record<string, unknown>;
        return data.entryType === "calories" && typeof data.calories === "number";
      })
      .slice(0, safeLimit)
      .map((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return {
          eventId: event._id,
          dayKey: event.dayKey,
          occurredAt: event.occurredAt,
          calories: Math.round(data.calories as number),
          note: typeof data.note === "string" ? data.note : undefined,
        };
      });
  },
});
