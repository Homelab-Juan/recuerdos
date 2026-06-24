// ── Live accumulation: how this module relates to the cycle lifecycle ──
//
// The "open cycle" is exactly one row in `finance_recurring` at any time
// per credit card, identified by the
// `by_creditAccountId_cycleStatus` index with `cycleStatus === "open"`.
// The amount on that row is the denormalized running total of all expense
// transactions charged to the credit card with `dayKey` falling inside
// [cycleStartDayKey, cycleEndDayKey). It is patched on transaction
// create/update/delete (this module's hooks) and frozen when
// `closeBillingCycle` flips it to `cycleStatus="closed"`.
//
// A closed cycle is NOT permanently frozen. A late transaction (a tx
// whose dayKey falls inside a closed cycle's range) is handled by the
// Branch (b) reopen logic in `applyTransactionToCreditCardCycle`:
//   1. The closed cycle is briefly marked "reopened" (inside this
//      atomic mutation, so observers never see it).
//   2. The cycle's amount and the auto-generated payment transaction's
//      amount are patched in place — preserving the payment tx's
//      `_id` and `recurringId` (the Point 3 linkage).
//   3. The cycle is flipped back to "closed".
//
// This module is the ONLY writer of `cycle.amount` for kind="expense"
// credit-card transactions outside of `closeBillingCycle`. The auto-
// recurring cron (`processRecurringDueDates`) skips kind="billing_cycle"
// rows (see convex/finance/autoRecurring.ts).

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type TxKind = "income" | "expense" | "transfer" | "initial_balance";

export type CycleAttributionTx = {
  _id: Id<"finance_transactions">;
  accountId: Id<"finance_accounts">;
  amount: number;
  kind: TxKind;
  dayKey: string;
  occurredAt: number;
  userId: Id<"users">;
  groupId?: Id<"finance_groups">;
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
    if (tx.kind !== "expense") return;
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
    return;
  }

  if (tx.kind !== "expense") return;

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
    return;
  }

  // ── Branch (c): no known cycle contains this dayKey ─────────────────
  if (currentFlag !== "unattributed") {
    await ctx.db.patch(tx._id, { cycleAttributionStatus: "unattributed" });
  }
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
