import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { addDays } from "../shared/dateUtils";
import { bumpWatermark } from "../sync/watermark";

function isExpenseOrBalance(kind: string): boolean {
  return kind === "expense" || kind === "initial_balance";
}

export const shiftCycleEndDay = mutation({
  args: {
    cycleId: v.id("finance_recurring"),
    deltaDays: v.union(v.literal(1), v.literal(-1)),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) throw new Error("Not authenticated");

    const cycle = await ctx.db.get("finance_recurring", args.cycleId);
    if (!cycle) throw new Error("Cycle not found");
    if (cycle.kind !== "billing_cycle") throw new Error("Not a billing cycle");
    if (cycle.cycleStatus !== "open") throw new Error("Only open cycles can be shifted");
    if (!cycle.cycleEndDayKey || !cycle.cycleStartDayKey || !cycle.timezone)
      throw new Error("Cycle missing required fields");
    if (cycle.userId !== userId)
      throw new Error("Not authorized");

    const oldEndDayKey = cycle.cycleEndDayKey;
    const newEndDayKey = addDays(oldEndDayKey, args.deltaDays);
    const isForward = args.deltaDays === 1;

    if (newEndDayKey <= cycle.cycleStartDayKey) {
      throw new Error("Shift would invert cycle range");
    }

    // Adjust the next open cycle's start if it begins at our old end
    if (cycle.creditAccountId) {
      const nextCycle = await ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", cycle.creditAccountId).eq("cycleStatus", "open"))
        .filter((q) => q.neq(q.field("_id"), cycle._id))
        .first();

      if (nextCycle && nextCycle.cycleStartDayKey === oldEndDayKey) {
        await ctx.db.patch(nextCycle._id, {
          cycleStartDayKey: newEndDayKey,
          updatedAt: Date.now(),
        });
      }
    }

    // Find credit-card expense transactions on the affected day
    const shiftDayKey = isForward ? oldEndDayKey : addDays(oldEndDayKey, -1);

    const affectedTxs = await ctx.db
      .query("finance_transactions")
      .withIndex("by_account_day", (q) =>
        q.eq("accountId", cycle.creditAccountId!).eq("dayKey", shiftDayKey))
      .collect();

    const cycleAmountDelta = affectedTxs
      .filter((tx) => isExpenseOrBalance(tx.kind))
      .reduce((sum, tx) => sum + tx.amount, 0);

    await ctx.db.patch(cycle._id, {
      cycleEndDayKey: newEndDayKey,
      amount: cycle.amount + (isForward ? cycleAmountDelta : -cycleAmountDelta),
      updatedAt: Date.now(),
    });

    // Clear unattributed flags on transactions entering the cycle (forward)
    // or set them on transactions leaving the cycle (backward)
    for (const tx of affectedTxs) {
      if (!isExpenseOrBalance(tx.kind)) continue;
      if (isForward && tx.cycleAttributionStatus === "unattributed") {
        await ctx.db.patch(tx._id, { cycleAttributionStatus: undefined });
      } else if (!isForward && tx.cycleAttributionStatus === undefined) {
        await ctx.db.patch(tx._id, {
          cycleAttributionStatus: "unattributed",
        });
      }
    }

    await bumpWatermark(ctx, cycle.userId);
    return { ok: true as const, newEndDayKey };
  },
});
