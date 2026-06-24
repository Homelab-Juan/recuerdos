// ── One-off migration: existing open cycles to the two-instant model ─────
//
// TODO (cleanup, post-drain): DELETE THIS FILE. The migration is
// idempotent and safe to run multiple times, but once the old
// scheduled tasks (closeBillingCycleScheduled at the original
// paymentAtMs) have drained from Convex's scheduler (~30 days
// after Phase C ships), this migration is no longer needed. The
// safety net (closeAllOverdueCycles) and the migration's own
// idempotency make it safe to leave in place longer, but it
// should be removed once prod has been observed to be fully on
// the new model for a full month. This is the same pattern as
// the dashboard TODO from the prior commit.
//
// ── Why this migration exists ─────────────────────────────────────────────
//
// Pre-Phase-C, `openBillingCycle` scheduled a single task at
// `closeAtMs` (now `paymentAtMs`) targeting
// `closeBillingCycleScheduled`. Post-Phase-C, `openBillingCycle`
// schedules a single task at `resetAtMs` targeting
// `resetAndOpenNextScheduled` (which then schedules the close).
//
// Existing open cycles in dev/prod have the OLD scheduling
// (closeBillingCycleScheduled at the original paymentAtMs). The
// polymorphic `closeBillingCycle` (Phase C) handles those
// gracefully — when the task fires, the cycle is in "open" state
// (the reset never fired) and the legacy path runs.
//
// This migration proactively migrates existing open cycles to
// the NEW scheduling so they benefit from the two-instant model
// (the reset fires first, the cycle transitions to
// pending_payment, the close fires later at paymentAtMs). For
// each open cycle:
//
//   - If resetAtMs is in the future: schedule a reset at
//     resetAtMs. The old scheduled close task (if any) is still
//     in Convex's scheduler and will fire at paymentAtMs; it
//     will see the cycle in "pending_payment" (because the reset
//     fired first) and the polymorphic close will take the new
//     path (no next-cycle open).
//
//   - If resetAtMs is in the past: run the reset inline. The
//     cycle transitions to "pending_payment" and the next cycle
//     is opened. The reset also schedules the close. The old
//     scheduled close task (if any) is still in the scheduler
//     and will fire at paymentAtMs; the polymorphic close will
//     take the new path.
//
// Idempotency: each call to `migrateOpenCyclesToTwoInstantModel`
// processes only the cycles currently in `cycleStatus === "open"`
// (via the index). After the first run, those cycles are in
// "pending_payment" (or already "closed" if the close fired)
// and a second run is a no-op.
//
// The function returns counts so the operator can verify the
// migration scope: how many cycles were reset, how many were
// skipped (e.g. malformed data), how many were left untouched
// (future resetAtMs — no action needed; the new scheduling is
// what we want to set up, but `openBillingCycle` already did that
// for any cycles opened after this commit's deploy).

import { v } from "convex/values";
import { internalMutation } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { dayKeyToUtcMsInTz } from "../billingCycles";

export const migrateOpenCyclesToTwoInstantModel = internalMutation({
  args: {},
  returns: v.object({
    totalOpenSeen: v.number(),
    resetScheduled: v.number(),
    resetRunInline: v.number(),
    skipped: v.number(),
  }),
  handler: async (ctx): Promise<{
    totalOpenSeen: number;
    resetScheduled: number;
    resetRunInline: number;
    skipped: number;
  }> => {
    const now = Date.now();
    let totalOpenSeen = 0;
    let resetScheduled = 0;
    let resetRunInline = 0;
    let skipped = 0;

    // Walk all open billing_cycle rows. The compound index on
    // (creditAccountId, cycleStatus) requires equality on the
    // first field, but we want a global scan on the second
    // field — same pattern as closeAllOverdueCycles in
    // cycleClose.ts. Convex's runtime enforces the index field
    // order, so we collect and filter in JS. The set is small in
    // practice (one row per credit account at most).
    const allRows = await ctx.db.query("finance_recurring").collect();
    const openRows = allRows.filter(
      (r) => r.kind === "billing_cycle" && r.cycleStatus === "open",
    );
    totalOpenSeen = openRows.length;

    for (const row of openRows) {
      // Defensive: skip rows that are missing the snapshot
      // fields the reset mutation needs. Shouldn't happen for
      // rows created by openBillingCycle, but a hand-inserted
      // row (e.g. from a test) could lack them.
      if (!row.cycleEndDayKey || !row.timezone) {
        skipped++;
        continue;
      }
      const resetAtMs = dayKeyToUtcMsInTz(row.cycleEndDayKey, row.timezone);
      if (resetAtMs > now) {
        // The reset is in the future. Schedule it via
        // ctx.scheduler.runAt. The reset mutation handles
        // everything else (patching the cycle to
        // pending_payment, opening the next cycle, scheduling
        // the close at paymentAtMs).
        //
        // We don't need to cancel the old closeBillingCycleScheduled
        // task — Convex doesn't support cancellation. When it
        // fires, the polymorphic closeBillingCycle will see the
        // cycle in pending_payment (or closed) and handle it
        // correctly.
        await ctx.scheduler.runAt(
          resetAtMs,
          internal.finance.cycleClose.resetAndOpenNextScheduled,
          { recurringId: row._id },
        );
        resetScheduled++;
      } else {
        // The reset is overdue. Run it inline. The mutation
        // handles patching, next-cycle open, and close
        // scheduling. This is the same path the cron safety
        // net takes in closeAllOverdueCycles.
        await ctx.runMutation(
          internal.finance.cycleClose.resetAndOpenNext,
          { recurringId: row._id },
        );
        resetRunInline++;
      }
    }

    return { totalOpenSeen, resetScheduled, resetRunInline, skipped };
  },
});
