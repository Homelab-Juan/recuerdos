// ── Live accumulation: how this module relates to the cycle lifecycle ──
//
// The "open cycle" is exactly one row in `finance_recurring` at any time
// per credit card, identified by the
// `by_creditAccountId_cycleStatus` index with `cycleStatus === "open"`.
// The amount on that row is the denormalized running total of all expense
// transactions charged to the credit card with `dayKey` falling inside
// [cycleStartDayKey, cycleEndDayKey). It is patched on transaction
// create/update/delete (this module's hooks) and frozen when
// `closePendingCycle` flips it to `cycleStatus="closed"`.
//
// Phase D adds a new intermediate state: `pending_payment` (set by
// `resetAndOpenNext` at cycle.resetAtMs, cleared by `closePendingCycle`
// at cycle.paymentAtMs). A cycle in `pending_payment` is frozen for
// accumulation — the cycle's range has ended and the next cycle has
// opened and is now accumulating. The auto-generated payment tx
// typically does NOT yet exist (it's created at paymentAtMs).
//
// A late transaction (a tx whose dayKey falls inside a closed or
// pending_payment cycle's range) is handled by the reopen logic in
// `applyTransactionToCreditCardCycle`. Three branches:
//
//   (a) The tx's dayKey is inside the genuinely current open cycle's
//       [start, end). Patch the open cycle's amount in place. If the
//       tx was previously flagged as unattributed, clear the flag.
//   (b) The tx's dayKey is inside a closed (or transiently reopened)
//       cycle's range. Atomically reopen-and-patch the cycle's amount,
//       find the auto-generated payment transaction by
//       (recurringId, dayKey) and patch its amount in place, then
//       close the cycle back. The "reopened" state is never observed
//       by other mutations.
//   (b') The tx's dayKey is inside a pending_payment cycle's range.
//       Phase D. Patch the cycle's amount in place. If the
//       auto-generated payment tx already exists (defensive case
//       covered below), patch its amount too. No status flip —
//       the payment tx either doesn't exist yet (normal case) or
//       already exists (defensive case); the cycle stays in
//       "pending_payment" either way.
//   (c) No known cycle contains the tx's dayKey (distant past or
//       future). Set cycleAttributionStatus="unattributed" on the tx
//       so the UI can surface a "Not linked to a payment cycle" badge.
//       The tx remains valid; this is informational only.
//
// ── Defensive payment-tx lookup in Branch (b') ────────────────────────────
//
// In the normal Phase D flow, a pending_payment cycle has NOT had
// paymentAtMs fire yet, so the auto-generated payment tx does not
// exist. The cycle's amount is the live, mutable value — patching
// it adjusts the payment amount that will be created at paymentAtMs.
//
// However, there are three defensive scenarios where the payment tx
// may already exist while the cycle is still in pending_payment:
//
//   1. An admin tool or future second client creates the payment
//      directly (e.g. for a manual adjustment) and leaves the
//      cycle in pending_payment until the reset fires.
//   2. A Convex deploy in flight at paymentAtMs: the scheduled
//      closePendingCycleScheduled is delayed; the cron safety net
//      eventually fires and creates the tx, but a few seconds
//      may have elapsed where the cycle is still pending_payment
//      AND the payment tx exists.
//   3. A future code path that creates the tx eagerly (e.g. for
//      export to a third-party accounting tool).
//
// To handle all three, Branch (b') does a defensive lookup of the
// auto-generated payment tx via the same `(recurringId, dayKey)`
// index Branch (b) uses. If found, patch its amount in place. The
// cycle's amount is ALWAYS patched (it's the source of truth in
// the pending_payment state). The "reopened" transient is not
// needed — the cycle hasn't gone through the close-and-pay flow
// yet, so there's no payment tx to keep in sync (in the normal
// case) or to keep in sync defensively (in the edge case).
//
// This module is the ONLY writer of `cycle.amount` for kind="expense"
// credit-card transactions outside of `resetAndOpenNext` and
// `closePendingCycle`. The auto-recurring cron
// (`processRecurringDueDates`) skips kind="billing_cycle" rows
// (see convex/finance/autoRecurring.ts).

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { adjustCreditAccountBalance } from "./transactionHelpers";
import { bumpWatermark } from "../sync/watermark";

type TxKind = "income" | "expense" | "transfer" | "initial_balance";

export type CycleAttributionTx = {
  _id: Id<"finance_transactions">;
  accountId: Id<"finance_accounts">;
  amount: number;
  kind: TxKind;
  dayKey: string;
  occurredAt: number;
  userId: Id<"users">;
  cycleAttributionStatus?: "unattributed" | undefined;
};

/**
 * Find the open billing cycle for a credit account. Returns null if
 * there is no open cycle. There is at most one open cycle per credit
 * account at any commit point (the close + reopen flow is atomic).
 */
async function findOpenCycle(
  ctx: MutationCtx,
  creditAccountId: Id<"finance_accounts">,
): Promise<Doc<"finance_recurring"> | null> {
  return await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStatus", (q) =>
      q.eq("creditAccountId", creditAccountId).eq("cycleStatus", "open"))
    .first();
}

/**
 * Find a closed (or transiently reopened) cycle whose
 * [cycleStartDayKey, cycleEndDayKey) contains `dayKey`. The contiguity
 * invariant tested in billingCycles.test.ts guarantees at most one
 * such row, so .first() is unambiguous.
 */
async function findClosedCycleContainingDayKey(
  ctx: MutationCtx,
  creditAccountId: Id<"finance_accounts">,
  dayKey: string,
): Promise<Doc<"finance_recurring"> | null> {
  return await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
      q.eq("creditAccountId", creditAccountId).lte("cycleStartDayKey", dayKey))
    .filter((q) => q.gt(q.field("cycleEndDayKey"), dayKey))
    .filter((q) => q.or(
      q.eq(q.field("cycleStatus"), "closed"),
      q.eq(q.field("cycleStatus"), "reopened"),
    ))
    .first();
}

/**
 * Find a pending_payment cycle whose
 * [cycleStartDayKey, cycleEndDayKey) contains `dayKey`. Mirrors
 * `findClosedCycleContainingDayKey` but filters on the
 * `pending_payment` status. Used by Branch (b') in
 * `applyTransactionToCreditCardCycle`. Contiguity invariant
 * guarantees at most one such row, so .first() is unambiguous.
 */
async function findPendingPaymentCycleContainingDayKey(
  ctx: MutationCtx,
  creditAccountId: Id<"finance_accounts">,
  dayKey: string,
): Promise<Doc<"finance_recurring"> | null> {
  return await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
      q.eq("creditAccountId", creditAccountId).lte("cycleStartDayKey", dayKey))
    .filter((q) => q.gt(q.field("cycleEndDayKey"), dayKey))
    .filter((q) => q.eq(q.field("cycleStatus"), "pending_payment"))
    .first();
}

function isDayKeyInRange(dayKey: string, start: string, end: string): boolean {
  return dayKey >= start && dayKey < end;
}

/**
 * Apply a single transaction to the credit-card billing cycle system.
 *
 *   sign = +1  → insert, or amount-increase (the cycle accumulates)
 *   sign = -1  → delete, or amount-decrease (the cycle decrements)
 *
 * Branches:
 *   (a) The tx's dayKey is inside the genuinely current open cycle's
 *       [start, end). Patch the open cycle's amount in place. If the
 *       tx was previously flagged as unattributed, clear the flag.
 *   (b) The tx's dayKey is inside a closed (or transiently reopened)
 *       cycle's range. Atomically reopen-and-patch the cycle's amount,
 *       find the auto-generated payment transaction by
 *       (recurringId, dayKey) and patch its amount in place, then
 *       close the cycle back. The "reopened" state is never observed
 *       by other mutations.
 *   (b') The tx's dayKey is inside a pending_payment cycle's range
 *       (Phase D). Patch the cycle's amount in place. Defensively
 *       look up the auto-generated payment tx by (recurringId, dayKey)
 *       and patch its amount if it exists (covers the edge case
 *       where the payment has already been created but the cycle
 *       hasn't been moved to "closed" yet). No status flip.
 *   (c) No known cycle contains the tx's dayKey (distant past or
 *       future). Set cycleAttributionStatus="unattributed" on the tx
 *       so the UI can surface a "Not linked to a payment cycle" badge.
 *       The tx remains valid; this is informational only.
 */
export async function applyTransactionToCreditCardCycle(
  ctx: MutationCtx,
  tx: CycleAttributionTx,
  sign: 1 | -1,
): Promise<void> {
  const account = await ctx.db.get("finance_accounts", tx.accountId);
  if (!account || account.type !== "credit") return;
  if (tx.amount <= 0) return;

  // Re-read the doc to get the canonical current state. The
  // `tx.cycleAttributionStatus` passed by the caller is the
  // pre-call value and may be stale (e.g. the caller just patched
  // the tx's dayKey into a known cycle range but the flag was set
  // when the tx was first created with a future date). Reading from
  // the doc is the source of truth.
  const currentTx = await ctx.db.get("finance_transactions", tx._id);
  const currentFlag = currentTx?.cycleAttributionStatus;

  // ── Branch (a): current open cycle ───────────────────────────────────
  const currentCycle = await findOpenCycle(ctx, tx.accountId);
  if (
    currentCycle
    && currentCycle.cycleStartDayKey !== undefined
    && currentCycle.cycleEndDayKey !== undefined
    && isDayKeyInRange(tx.dayKey, currentCycle.cycleStartDayKey, currentCycle.cycleEndDayKey)
  ) {
    const isValidKind = tx.kind === "expense" || tx.kind === "initial_balance";
    if (!isValidKind) return;
    await ctx.db.patch(currentCycle._id, {
      amount: currentCycle.amount + sign * tx.amount,
      updatedAt: Date.now(),
    });
    // Self-heal: if the doc is currently flagged as unattributed
    // (e.g. the user just edited its dayKey into a known cycle range),
    // clear the flag now that it is attributed.
    if (currentFlag === "unattributed") {
      await ctx.db.patch(tx._id, { cycleAttributionStatus: undefined });
    }
    await bumpWatermark(ctx, tx.userId);
    return;
  }

  const isCycleKind = tx.kind === "expense" || tx.kind === "initial_balance";
  if (!isCycleKind) return;

  // ── Branch (b): reopen a closed cycle for a late transaction ────────
  const closedCycle = await findClosedCycleContainingDayKey(ctx, tx.accountId, tx.dayKey);
  if (closedCycle) {
    // 1. Reopen the cycle and adjust its amount in a single patch.
    await ctx.db.patch(closedCycle._id, {
      cycleStatus: "reopened",
      amount: closedCycle.amount + sign * tx.amount,
      updatedAt: Date.now(),
    });

    // 2. Find the auto-generated payment transaction. The
    //    by_recurringId_dayKey index gives us a unique lookup because
    //    closeBillingCycle is the only writer of (recurringId,
    //    dayKey) == (closedCycle._id, closedCycle.cycleEndDayKey) —
    //    the auto-recurring cron skips billing_cycle rows.
    const cycleEndDayKey = closedCycle.cycleEndDayKey;
    if (cycleEndDayKey) {
      const paymentTx = await ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", closedCycle._id).eq("dayKey", cycleEndDayKey))
        .first();

      if (paymentTx) {
        await ctx.db.patch(paymentTx._id, {
          amount: paymentTx.amount + sign * tx.amount,
          updatedAt: Date.now(),
        });

        // Keep the credit-side balance adjustment in sync.
        // When the payment amount changes, the checking-side trigger
        // already handles the delta on the checking account; we must
        // also adjust the credit account on the other side of the
        // ledger so checkingMinusCreditBalance stays neutral.
        if (paymentTx.creditCardPaymentCreditAccountId) {
          await adjustCreditAccountBalance(
            ctx,
            paymentTx.creditCardPaymentCreditAccountId,
            sign * tx.amount,
          );
        }
      }
      // If paymentTx is null, the user has soft-deleted the auto-
      // generated payment. The cycle amount is still patched; the
      // payment tx cannot be. (Documented limitation.)
    }

    // 3. Close the cycle back. The "reopened" state is never observed.
    await ctx.db.patch(closedCycle._id, {
      cycleStatus: "closed",
      updatedAt: Date.now(),
    });

    // Self-heal the flag, same as Branch (a).
    if (currentFlag === "unattributed") {
      await ctx.db.patch(tx._id, { cycleAttributionStatus: undefined });
    }
    await bumpWatermark(ctx, tx.userId);
    return;
  }

  // ── Branch (b'): late tx in a pending_payment cycle's range ────────
  //
  // The cycle has been reset (accumulation stopped) but the
  // scheduled close hasn't fired yet. In the normal case, the
  // auto-generated payment tx does NOT exist — the close will
  // create it at paymentAtMs using whatever amount is on the
  // cycle at that moment. Patching the cycle's amount now is
  // sufficient: the close reads the cycle's current amount.
  //
  // Defensive case (per the user's design nuance): the payment
  // tx may already exist if (a) an admin tool or future client
  // created it directly, (b) the cron safety net created it
  // before the scheduled close had a chance to run, or (c) a
  // future code path creates it eagerly. In any of these cases,
  // we ALSO patch the payment tx's amount so the user-visible
  // payment reflects the late-tx update. The cycle stays in
  // "pending_payment" (no "reopened" transient needed) — the
  // close is a separate event.
  const pendingCycle = await findPendingPaymentCycleContainingDayKey(ctx, tx.accountId, tx.dayKey);
  if (pendingCycle) {
    // 1. Patch the cycle's amount in place. The close will
    //    read this updated amount when it fires.
    await ctx.db.patch(pendingCycle._id, {
      amount: pendingCycle.amount + sign * tx.amount,
      updatedAt: Date.now(),
    });

    // 2. Defensive payment-tx lookup. The lookup uses the same
    //    (recurringId, dayKey) index Branch (b) uses. If the tx
    //    exists (defensive case), patch its amount too. If not
    //    (normal case), the close will create it later with
    //    the updated amount.
    const cycleEndDayKey = pendingCycle.cycleEndDayKey;
    if (cycleEndDayKey) {
      const paymentTx = await ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) =>
          q.eq("recurringId", pendingCycle._id).eq("dayKey", cycleEndDayKey))
        .first();

      if (paymentTx) {
        await ctx.db.patch(paymentTx._id, {
          amount: paymentTx.amount + sign * tx.amount,
          updatedAt: Date.now(),
        });

        // Same credit-side balance sync as Branch (b). The trigger
        // handles the checking side; we adjust the credit side to
        // keep checkingMinusCreditBalance neutral.
        if (paymentTx.creditCardPaymentCreditAccountId) {
          await adjustCreditAccountBalance(
            ctx,
            paymentTx.creditCardPaymentCreditAccountId,
            sign * tx.amount,
          );
        }
      }
      // If paymentTx is null, the normal case: the close will
      // create it later using the cycle's updated amount.
    }

    // 3. Self-heal the flag, same as Branch (a) and (b).
    if (currentFlag === "unattributed") {
      await ctx.db.patch(tx._id, { cycleAttributionStatus: undefined });
    }
    await bumpWatermark(ctx, tx.userId);
    return;
  }

  // ── Branch (c): no known cycle contains this dayKey ─────────────────
  if (currentFlag !== "unattributed") {
    await ctx.db.patch(tx._id, { cycleAttributionStatus: "unattributed" });
  }
  await bumpWatermark(ctx, tx.userId);
}

/**
 * Reverse the old cycle contribution and apply the new one, in a
 * single pair of calls. Used by `updateTransaction` and
 * `updateTransactionWithAllocations` to handle the diff between the
 * pre-patch and post-patch states.
 *
 * The two calls share the same `_id`; the helper is a no-op for
 * non-credit accounts, closed-or-future cycles (Branch c just sets
 * the flag on whichever side is the "after" state).
 */
export async function applyTransactionDiffToCycles(
  ctx: MutationCtx,
  oldTx: CycleAttributionTx,
  newTx: CycleAttributionTx,
): Promise<void> {
  await applyTransactionToCreditCardCycle(ctx, oldTx, -1);
  await applyTransactionToCreditCardCycle(ctx, newTx, +1);
}
