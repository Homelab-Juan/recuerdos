import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { requireRoutineOwner } from "./helpers";
import { bumpWatermark } from "../sync/watermark";

// ─── Calendar assignment queries ──────────────────────────────────────────────
//
// These are the performance-critical paths.  Every workout session starts
// with "what routine am I doing today?" — that must be a single indexed
// O(1) read, not a scan.

/**
 * Get the routine assigned to a specific calendar day.
 * Cost: 1 read via by_user_day index (equality on userId + dayKey).
 * Returns null if no routine has been assigned for that day.
 */
export const getAssignmentForDay = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    return await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .unique();
  },
});

/**
 * Get all assignments within an inclusive [startKey, endKey] date range.
 * The by_user_day index supports range scans on the trailing dayKey field,
 * so fetching a 7-day week costs 1 range scan, not 7 point lookups.
 *
 * Maximum result set per call: caller-scoped (only this user's rows).
 * For a 4-week view: use startKey = Monday, endKey = Sunday+28.
 */
export const getAssignmentsForRange = query({
  args: { startKey: v.string(), endKey: v.string() },
  handler: async (ctx, { startKey, endKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).gte("dayKey", startKey).lte("dayKey", endKey),
      )
      .take(365);
  },
});

/**
 * Get today's assignment + the routine name in one query to avoid a
 * client-side waterfall (assignment → routineId → routine.name).
 * Cost: 1 index read for the assignment + 1 document read for the routine
 * (ctx.db.get is an O(1) primary key read).
 */
export const getTodayContext = query({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const assignment = await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .unique();
    if (!assignment) return null;
    const routine = await ctx.db.get(assignment.routineId);
    if (!routine) return null;
    return { assignment, routine };
  },
});

// ─── Calendar assignment mutations ────────────────────────────────────────────

/**
 * Assign (or switch) a routine for a calendar day.
 * Upsert pattern: 1 indexed read + 1 write.
 * Uniqueness guarantee: by_user_day index + this upsert is the single writer
 * path.  No race condition risk for single-user scheduling because Convex
 * mutations are serialized per-user by the optimistic concurrency model.
 */
export const assignRoutine = mutation({
  args: {
    dayKey: v.string(),
    routineId: v.id("fitness_routines"),
  },
  handler: async (ctx, { dayKey, routineId }) => {
    const userId = await requireAuth(ctx);
    await requireRoutineOwner(ctx, routineId, userId);

    const existing = await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, { routineId, updatedAt: Date.now() });
      await bumpWatermark(ctx, userId);
      return existing._id;
    }
    const id = await ctx.db.insert("fitness_calendar_assignments", {
      userId,
      dayKey,
      routineId,
      updatedAt: Date.now(),
    });
    await bumpWatermark(ctx, userId);
    return id;
  },
});

/**
 * Remove a routine assignment for a day (mark as rest day).
 * Cost: 1 indexed read + 1 delete.
 */
export const unassignDay = mutation({
  args: { dayKey: v.string() },
  handler: async (ctx, { dayKey }) => {
    const userId = await requireAuth(ctx);
    const existing = await ctx.db
      .query("fitness_calendar_assignments")
      .withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", dayKey),
      )
      .unique();
    if (existing) await ctx.db.delete(existing._id);
    await bumpWatermark(ctx, userId);
  },
});
