// ── Billing cycle lifecycle: two events, four states ──────────────────────
//
// The credit-card cycle has TWO event instants (Phase A) and FOUR
// cycleStatus values (Phase C):
//
//   resetAtMs     = 00:00 local on cycleEndDayKey in the account's
//                   timezone. The cycle stops accepting new
//                   accumulation; the next cycle opens and starts
//                   accumulating. The current cycle transitions to
//                   "pending_payment".
//
//   paymentAtMs   = paymentDay of the cycle's end month at
//                   closingTime in the account's timezone. The
//                   auto-generated payment transaction is created
//                   in the parent checking account. The cycle
//                   transitions to "closed".
//
//   "open"             — the cycle currently accumulating live
//                        expense transactions. One per credit
//                        account at a time. (Unchanged invariant.)
//   "pending_payment"  — the cycle's range has ended (resetAtMs
//                        fired) and accumulation has stopped, but
//                        paymentAtMs hasn't fired yet. The next
//                        cycle has already opened and is
//                        accumulating. Sits alongside the new
//                        "open" cycle for the duration of the
//                        "between reset and payment" window.
//   "closed"           — payment has fired; the auto-generated
//                        payment tx exists in the parent checking
//                        account. Frozen, awaiting possible
//                        late-tx reopen (Branch b in
//                        cycleAccumulation.ts).
//   "reopened"         — transient, only visible inside a single
//                        atomic mutation. A closed cycle that just
//                        absorbed a late-tx reopen.
//
// ── Transitions and the rows that own them ─────────────────────────────────
//
// IMPORTANT: this module owns two recurrings per credit card at the
// reset→pending_payment transition, not one.
//
// When the reset fires at resetAtMs (resetAndOpenNext):
//   1. The current `finance_recurring` row (kind="billing_cycle",
//      cycleStatus="open") is PATCHED to cycleStatus="pending_payment".
//      Its cycleStartDayKey, cycleEndDayKey, closingTime, and
//      timezone are NEVER touched. The frozen row is the historical
//      record of "what this cycle accumulated, awaiting payment".
//   2. A NEW `finance_recurring` row is INSERTED (by openBillingCycle,
//      invoked at the end of resetAndOpenNext) with
//      cycleStatus="open", amount=0, and the boundaries of the next
//      cycle. The new row captures any config changes the user made
//      to the credit account (resetDay, paymentDay, closingTime,
//      timezone) since the previous cycle opened.
//
// When the payment fires at paymentAtMs (closePendingCycle):
//   1. The pending_payment row is PATCHED to cycleStatus="closed".
//      Its amount is FROZEN. The frozen row is the historical
//      record of "what got paid on this cycle".
//   2. The auto-generated payment transaction is created in the
//      parent checking account, referencing the closed cycle's _id
//      via `recurringId` and `cycleEndDayKey` via `dayKey` (Point 3
//      linkage — the cycleAccumulation reopen path looks it up by
//      these two values).
//   3. The next cycle is NOT opened here — the reset already did
//      that. This is the key behavioral difference from the old
//      single-event model.
//
// Why two rows, not one mutated in place?
//   - History: closed cycles are read-only financial records.
//   - Idempotency: the transitions are unambiguous — the reset
//     bails on cycleStatus !== "open", the close bails on
//     cycleStatus !== "pending_payment".
//   - Config change semantics: the open cycle's stored config
//     (closingTime + timezone) is immutable; new cycles pick up
//     fresh values. The snapshot pinning on the cycle row means
//     a mid-cycle edit to the account does not shift the
//     already-scheduled payment (Q4 design decision).
//
// ── closeBillingCycle (legacy compatibility alias) ────────────────────────
//
// Pre-Phase-C, `openBillingCycle` scheduled a single task at
// `closeAtMs` (now `paymentAtMs`) that ran `closeBillingCycle`,
// which expected `cycleStatus === "open"`. Post-Phase-C, the
// open only schedules the reset; the close is scheduled by the
// reset and the cycle transitions to `pending_payment` before
// the close fires.
//
// `closeBillingCycle` is kept as a thin alias that delegates
// to `closePendingCycle`. Any pre-Phase-C scheduled task that
// fires while the cycle is in `pending_payment` (the typical
// case after the new reset has fired) will be handled by the
// delegate. Any pre-Phase-C task that fires while the cycle is
// still `open` (the rare case where resetAtMs > paymentAtMs in
// the old scheduling, which is now hard-rejected by the form
// + server validation in Phase E) bails with
// `not_pending_payment`; the new reset task will eventually
// fire and the new close will follow.
//
// Since finance hasn't shipped to prod, no pre-Phase-C tasks
// are in production. The alias is here only for the dev
// environment and for any future one-off invocations.
//
// ── Late transactions and reopen semantics ────────────────────────────────
//
// Closed cycles are NOT permanently frozen. A late transaction (a
// tx whose dayKey falls inside a closed cycle's [start, end)
// range) is handled by `applyTransactionToCreditCardCycle` (see
// cycleAccumulation.ts), which:
//   1. Finds the closed cycle via by_creditAccountId_cycleStartDayKey.
//   2. Patches the cycle's amount and the auto-generated payment
//      transaction's amount in place — preserving the payment tx's
//      `_id` and `recurringId`.
//   3. Briefly flips the cycle's status to "reopened" and back to
//      "closed" within the same atomic mutation, so the "reopened"
//      state is never observed by other mutations or queries.
//
// Phase D adds Branch (b') for late txs in `pending_payment`
// cycles — the payment tx may or may not exist yet, and the
// branch handles both cases defensively.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, type MutationCtx } from "../_generated/server";
import { computePaymentAtMs, dayKeyToUtcMsInTz } from "./billingCycles";
import { findOrCreateCreditCardPaymentCategory } from "./creditCardPaymentCategory";
import { openBillingCycle } from "./cycleOpen";
import { internalMutation } from "./functions";
import { adjustCreditAccountBalance } from "./transactionHelpers";
import { bumpWatermark } from "../sync/watermark";

/**
 * Shared helper: create the auto-generated payment transaction in
 * the parent checking account. Both close paths (closeBillingCycle
 * legacy "open" path and closePendingCycle) use this so the
 * payment-tx-creation contract is defined in exactly one place.
 *
 * Returns the new payment tx's _id. The caller is responsible
 * for patching the cycle to "closed" — this helper does not
 * touch the cycle row.
 *
 * Exported for the billing-cycle repair path
 * (convex/finance/cycleRepair.ts) so a reconstructed missed cycle
 * creates its payment through the exact same contract.
 */
export async function createAutoPaymentTransaction(
  ctx: MutationCtx,
  cycle: Doc<"finance_recurring">,
  creditAccount: Doc<"finance_accounts">,
): Promise<Id<"finance_transactions">> {
  if (!creditAccount.parentAccountId) {
    throw new Error("createAutoPaymentTransaction: credit account has no parent");
  }
  if (!cycle.cycleEndDayKey) {
    throw new Error("createAutoPaymentTransaction: cycle has no cycleEndDayKey");
  }
  const { categoryId } = await findOrCreateCreditCardPaymentCategory(ctx, {
    userId: cycle.userId,
    locale: cycle.cycleLocale ?? "es",
  });
  const now = Date.now();
  return await ctx.db.insert("finance_transactions", {
    userId: cycle.userId,
    accountId: creditAccount.parentAccountId,
    categoryId,
    name: `Credit card payment — ${creditAccount.name}`,
    amount: cycle.amount,
    kind: "expense",
    dayKey: cycle.cycleEndDayKey,
    occurredAt: now,
    source: "auto",
    // Phase 6: isBudgetedTransaction returns false for this row so
    // the individual card expenses aren't double-counted.
    excludeFromBudget: true,
    // The credit account that this payment reduces debt for.
    // Used by adjustCreditAccountBalance and (in a future change)
    // by computePostDayAdjustments for as-of-date reversal.
    creditCardPaymentCreditAccountId: creditAccount._id,
    // Point 3 linkage: the auto-generated payment tx references its
    // cycle recurring. The cycleAccumulation reopen path finds
    // this tx via by_recurringId_dayKey to patch its amount in
    // place when a late transaction reopens the cycle.
    recurringId: cycle._id,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * After the trigger has debited the checking account (via the expense
 * transaction above), also credit the credit account so that
 * checkingMinusCreditBalance stays neutral on the payment.
 * Must be called AFTER createAutoPaymentTransaction within the same
 * mutation so the credit-side fix is atomic with the payment creation.
 */
async function patchCreditBalanceForPayment(
  ctx: MutationCtx,
  creditAccount: Doc<"finance_accounts">,
  amount: number,
): Promise<void> {
  await adjustCreditAccountBalance(ctx, creditAccount._id, amount);
}

// ── resetAndOpenNext ──────────────────────────────────────────────────────
//
// Fired at `cycle.resetAtMs`. Transitions the current "open" cycle
// to "pending_payment" AND opens the next cycle (which will be the
// new "open" cycle). Atomically.
//
// Then schedules the close at `paymentAtMs` (re-derived from the
// cycle's snapshotted config — Q4 pinning). The close is
// scheduled HERE, not in openBillingCycle, so the same-instant
// case (Case B in the Phase A design notes) is handled
// deterministically: the reset runs first, the close runs second
// and sees a `pending_payment` row.

export const resetAndOpenNext = internalMutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (ctx, args): Promise<
    | { ok: true; newRecurringId: Id<"finance_recurring">; paymentTxScheduled: boolean }
    | { skipped: true; reason: string }
  > => {
    const cycle = await ctx.db.get("finance_recurring", args.recurringId);
    if (!cycle) return { skipped: true, reason: "cycle_not_found" };
    if (cycle.kind !== "billing_cycle") return { skipped: true, reason: "not_a_cycle_row" };
    if (cycle.cycleStatus !== "open") {
      return { skipped: true, reason: "not_open" };
    }
    if (!cycle.creditAccountId || !cycle.cycleEndDayKey || !cycle.timezone) {
      return { skipped: true, reason: "missing_fields" };
    }

    // Guard: if the cycle's end day was shifted forward (via shiftCycleEndDay),
    // the originally scheduled reset fires too early. Recompute the intended
    // reset instant from the current cycleEndDayKey and reschedule.
    const intendedResetAtMs = dayKeyToUtcMsInTz(cycle.cycleEndDayKey, cycle.timezone);
    if (Date.now() < intendedResetAtMs) {
      await ctx.scheduler.runAt(
        intendedResetAtMs,
        internal.finance.cycleClose.resetAndOpenNextScheduled,
        { recurringId: cycle._id },
      );
      return { skipped: true, reason: "boundary_extended" };
    }

    const creditAccount = await ctx.db.get("finance_accounts", cycle.creditAccountId);
    if (!creditAccount) {
      // The credit account was deleted between open and reset;
      // just mark the cycle pending_payment and don't open the next.
      await ctx.db.patch(cycle._id, {
        cycleStatus: "pending_payment",
        updatedAt: Date.now(),
      });
      await bumpWatermark(ctx, cycle.userId);
      return { skipped: true, reason: "credit_account_deleted" };
    }

    // Snapshot the close schedule BEFORE patching the cycle, so we
    // can use the snapshotted values (Q4 pinning). The cycle row
    // has all four values pinned at open time.
    if (!cycle.closingTime || !cycle.timezone || cycle.dayOfMonth === undefined) {
      // Defensive: a billing_cycle row should always have these.
      // Mark the cycle pending_payment but skip the close schedule
      // and the next-cycle open.
      await ctx.db.patch(cycle._id, {
        cycleStatus: "pending_payment",
        updatedAt: Date.now(),
      });
      await bumpWatermark(ctx, cycle.userId);
      return { skipped: true, reason: "missing_snapshot_fields" };
    }
    const paymentAtMs = computePaymentAtMs(
      cycle.cycleEndDayKey,
      cycle.dayOfMonth,
      cycle.closingTime,
      cycle.timezone,
    );

    // Open the next cycle FIRST, anchored at the reset instant
    // (00:00 local on cycleEndDayKey in the account's tz). This
    // ensures the new cycle's range is computed from the
    // boundary, not from `Date.now()`. We patch the old cycle
    // AFTER opening the next so a concurrent reader of the new
    // cycle sees a consistent world (the old cycle is the one
    // being closed; the new one is the one accumulating).
    //
    // Actually, we patch the old cycle FIRST: the new cycle's
    // open path checks for an existing "open" cycle (the at-most-
    // one invariant) and bails if one exists. If we open the new
    // first, the check sees the old "open" cycle and bails. So
    // patch old → open new is the only order that works.
    await ctx.db.patch(cycle._id, {
      cycleStatus: "pending_payment",
      updatedAt: Date.now(),
    });
    const anchorMs = dayKeyToUtcMsInTz(cycle.cycleEndDayKey, creditAccount.timezone!);
    const newRecurringId = await openBillingCycle(ctx, creditAccount, {
      locale: cycle.cycleLocale ?? "es",
      anchorMs,
    });

    // Schedule the close at paymentAtMs. This is the close the
    // reset is responsible for enqueuing (per the Q1 ordering
    // guarantee for the same-instant Case B).
    await ctx.scheduler.runAt(
      paymentAtMs,
      internal.finance.cycleClose.closePendingCycleScheduled,
      { recurringId: cycle._id },
    );

    await bumpWatermark(ctx, cycle.userId);
    return { ok: true, newRecurringId, paymentTxScheduled: true };
  },
});

/**
 * Internal action: wraps `resetAndOpenNext` so the scheduler can
 * invoke it as an `internal.<path>` function reference. Convex's
 * scheduler.runAt accepts internal mutations directly, but
 * exposing a stable action entry point keeps the call sites
 * readable.
 */
export const resetAndOpenNextScheduled = internalAction({
  args: { recurringId: v.id("finance_recurring") },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runMutation(internal.finance.cycleClose.resetAndOpenNext, {
      recurringId: args.recurringId,
    });
    return null;
  },
});

// ── closePendingCycle ─────────────────────────────────────────────────────
//
// Fired at `cycle.paymentAtMs`. Transitions the cycle from
// "pending_payment" to "closed" and creates the auto-generated
// payment transaction. Does NOT open the next cycle — the reset
// already did that.

export const closePendingCycle = internalMutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (ctx, args): Promise<
    | { ok: true; paymentAmount: number; paymentTxId: Id<"finance_transactions"> }
    | { skipped: true; reason: string }
  > => {
    const cycle = await ctx.db.get("finance_recurring", args.recurringId);
    if (!cycle) return { skipped: true, reason: "cycle_not_found" };
    if (cycle.kind !== "billing_cycle") return { skipped: true, reason: "not_a_cycle_row" };
    if (cycle.cycleStatus !== "pending_payment") {
      return { skipped: true, reason: "not_pending_payment" };
    }
    if (!cycle.creditAccountId) return { skipped: true, reason: "missing_credit_account_id" };

    const creditAccount = await ctx.db.get("finance_accounts", cycle.creditAccountId);
    if (!creditAccount) {
      // The credit account was deleted between reset and close;
      // just mark the cycle closed and don't create the payment.
      await ctx.db.patch(cycle._id, { cycleStatus: "closed", updatedAt: Date.now() });
      await bumpWatermark(ctx, cycle.userId);
      return { skipped: true, reason: "credit_account_deleted" };
    }
    if (!creditAccount.parentAccountId) {
      await ctx.db.patch(cycle._id, { cycleStatus: "closed", updatedAt: Date.now() });
      await bumpWatermark(ctx, cycle.userId);
      return { skipped: true, reason: "missing_parent_account" };
    }

    // Create the payment tx. The shared helper handles the
    // find-or-create-category, the parent-account lookup, the
    // excludeFromBudget flag, and the recurringId linkage.
    const paymentTxId = await createAutoPaymentTransaction(ctx, cycle, creditAccount);

    // Credit-side balance correction: the trigger already debited the
    // checking account for the expense. We now need to increase the
    // credit account's movement (reduce displayed debt) so that
    // checkingMinusCreditBalance stays neutral on the payment.
    // This is done AFTER the tx insert so the trigger has already
    // run; we patch the balance table directly.
    await patchCreditBalanceForPayment(ctx, creditAccount, cycle.amount);

    // Mark the cycle closed. The frozen amount and boundaries are
    // the historical record of "what got paid on this cycle".
    await ctx.db.patch(cycle._id, {
      cycleStatus: "closed",
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, cycle.userId);
    return { ok: true, paymentAmount: cycle.amount, paymentTxId };
  },
});

/**
 * Internal action: wraps `closePendingCycle` so the scheduler can
 * invoke it as an `internal.<path>` function reference.
 */
export const closePendingCycleScheduled = internalAction({
  args: { recurringId: v.id("finance_recurring") },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runMutation(internal.finance.cycleClose.closePendingCycle, {
      recurringId: args.recurringId,
    });
    return null;
  },
});

// ── closeBillingCycle (legacy compatibility alias) ────────────────────────
//
// Pre-Phase-C, this was the single close transition invoked by
// `closeBillingCycleScheduled` at `closeAtMs` (now `paymentAtMs`).
// Post-Phase-C, the canonical close path is `closePendingCycle`,
// scheduled by `resetAndOpenNext` at `paymentAtMs` after the
// cycle transitions to `pending_payment`.
//
// Since finance hasn't shipped to prod yet, no pre-Phase-C
// scheduled tasks are in flight that would target this function.
// The wrapper is kept as a thin alias for any test or one-off
// invocation that still references it. New scheduled tasks
// target `closePendingCycleScheduled` directly.

export const closeBillingCycle = internalMutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { ok: true; paymentAmount: number; paymentTxId: Id<"finance_transactions"> }
    | { skipped: true; reason: string }
  > => {
    return await ctx.runMutation(
      internal.finance.cycleClose.closePendingCycle,
      { recurringId: args.recurringId },
    );
  },
});

/**
 * Internal action: wraps `closePendingCycle` so the scheduler can
 * invoke it as an `internal.<path>` function reference. Kept as
 * `closeBillingCycleScheduled` (the historical name) for any
 * pre-Phase-C scheduled task that may still reference it. New
 * code schedules `closePendingCycleScheduled` directly.
 */
export const closeBillingCycleScheduled = internalAction({
  args: { recurringId: v.id("finance_recurring") },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runMutation(internal.finance.cycleClose.closePendingCycle, {
      recurringId: args.recurringId,
    });
    return null;
  },
});

// ── Safety net ────────────────────────────────────────────────────────────
//
// Catches any cycle transition the per-cycle scheduler.runAt
// missed (e.g. Convex deploy in flight at the reset or payment
// instant). Runs daily at 06:00 UTC (after the auto-recurring
// cron). Two transition types, one function:
//
//   1. "open" cycle whose resetAtMs + 5min < now
//      → call resetAndOpenNext. The reset transitions the cycle
//        to pending_payment and opens the next cycle; the
//        transition also schedules the close. Full recovery.
//
//   2. "pending_payment" cycle whose paymentAtMs + 5min < now
//      → call closePendingCycle. The close creates the payment
//        tx and marks the cycle closed. Full recovery.
//
// The 5min grace window is the same as the pre-Phase-C safety
// net; it absorbs scheduler jitter. The cron is unchanged
// (06:00 UTC, internal.finance.cycleClose.closeAllOverdueCycles).

export const closeAllOverdueCycles = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const fiveMin = 5 * 60_000;
    // The compound index `by_creditAccountId_cycleStatus` requires
    // equality on the FIRST field (`creditAccountId`) when used via
    // `withIndex`, but we want to filter on the SECOND field
    // (`cycleStatus`) for a global scan. Convex's runtime enforces
    // the index field order, so a cast wouldn't help. Instead, we
    // collect all `kind === "billing_cycle"` rows and filter in JS.
    // The set is small in practice (one open + one pending_payment
    // row per credit account at most).
    const allRows = await ctx.db.query("finance_recurring").collect();
    const openRows = allRows.filter(
      (r) => r.kind === "billing_cycle" && r.cycleStatus === "open",
    );
    const pendingRows = allRows.filter(
      (r) => r.kind === "billing_cycle" && r.cycleStatus === "pending_payment",
    );

    const results: Array<{ id: Id<"finance_recurring">; transition: "reset" | "close"; result: unknown }> = [];

    // 1. Open cycles whose resetAtMs is overdue.
    for (const row of openRows) {
      if (!row.cycleEndDayKey || !row.closingTime || !row.timezone) continue;
      if (row.dayOfMonth === undefined) continue;
      // resetAtMs is re-derivable from cycleEndDayKey + tz.
      const resetAtMs = dayKeyToUtcMsInTz(row.cycleEndDayKey, row.timezone);
      if (resetAtMs + fiveMin > now) continue;
      const result = await ctx.runMutation(
        internal.finance.cycleClose.resetAndOpenNext,
        { recurringId: row._id },
      );
      results.push({ id: row._id, transition: "reset", result });
    }

    // 2. Pending_payment cycles whose paymentAtMs is overdue.
    for (const row of pendingRows) {
      if (!row.cycleEndDayKey || !row.closingTime || !row.timezone) continue;
      if (row.dayOfMonth === undefined) continue;
      const paymentAtMs = computePaymentAtMs(
        row.cycleEndDayKey,
        row.dayOfMonth,
        row.closingTime,
        row.timezone,
      );
      if (paymentAtMs + fiveMin > now) continue;
      const result = await ctx.runMutation(
        internal.finance.cycleClose.closePendingCycle,
        { recurringId: row._id },
      );
      results.push({ id: row._id, transition: "close", result });
    }

    return { processed: results.length, results };
  },
});
