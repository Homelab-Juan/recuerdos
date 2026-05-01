import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";

export const logWeight = mutation({
  args: {
    dayKey: v.string(),
    weight: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (args.weight <= 0) throw new Error("El peso debe ser mayor que 0");

    const tracker = await ctx.db
      .query("userTrackers")
      .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", "weight"))
      .first();

    if (!tracker) throw new Error("Configura el tracker de peso primero");

    const now = Date.now();
    await ctx.db.insert("trackerEvents", {
      userId,
      trackerId: tracker._id,
      trackerType: "weight",
      occurredAt: now,
      dayKey: args.dayKey,
      data: {
        entryType: "weight",
        weight: args.weight,
        ...(args.note ? { note: args.note } : {}),
      },
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(tracker._id, { lastEventAt: now });
  },
});
