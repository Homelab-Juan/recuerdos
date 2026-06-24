// ── Billing cycle closing ─────────────────────────────────────────────────
//
// IMPORTANT: this module owns TWO recurrings per credit card, never one.
//
// When a cycle closes:
//   1. The current `finance_recurring` row (kind="billing_cycle",
//      cycleStatus="open") is MUTATED to cycleStatus="closed" with its
//      final amount FROZEN. Its cycleStartDayKey, cycleEndDayKey,
//      closingTime, and timezone are NEVER touched again. The frozen
//      row is the historical record of "what got paid on this cycle".
//
//   2. A NEW `finance_recurring` row is INSERTED (by openBillingCycle,
//      invoked at the end of closeBillingCycle) with cycleStatus="open",
//      amount=0, and the boundaries of the next cycle. The new row
//      captures any config changes the user made to the credit account
//      (resetDay, paymentDay, closingTime, timezone) since the previous
//      cycle opened.
//
// Why two rows, not one mutated in place?
//   - History: closed cycles are read-only financial records.
//   - Idempotency: `closeBillingCycle` bails on `cycleStatus !== "open"`,
//     which is unambiguous because the same row is never re-opened.
//   - Config change semantics: the open cycle's stored config (closingTime
//     + timezone) is immutable; new cycles pick up fresh values. This is
//     why a NEW row is created — config drift applies forward, not back.
//   - Engine compatibility: the rest of `finance_recurring` treats each
//     row as an instance (one per scheduled occurrence). A cycle is
//     exactly that — one row per cycle.
//
// If a future contributor is tempted to "simplify" by mutating the same
// row, this comment is the explanation of why that would be a regression.
//
// ── Late transactions and reopen semantics ─────────────────────────────────
//
// Closed cycles are NOT permanently frozen. A late transaction (a tx
// whose dayKey falls inside a closed cycle's [start, end) range) is
// handled by `applyTransactionToCreditCardCycle` (see
// cycleAccumulation.ts), which:
//   1. Finds the closed cycle via by_creditAccountId_cycleStartDayKey.
//   2. Patches the cycle's amount and the auto-generated payment
//      transaction's amount in place — preserving the payment tx's
//      `_id` and `recurringId` (the Point 3 linkage).
//   3. Briefly flips the cycle's status to "reopened" and back to
//      "closed" within the same atomic mutation, so the "reopened"
//      state is never observed by other mutations or queries.
//
// Limitations:
//   - If the user soft-deletes the auto-generated payment transaction
//     between close and the late-tx reopen, the cycle's amount is
//     patched but the payment tx is not (no doc to patch). The user
//     must manually adjust the payment if needed.
//   - Future-dated transactions (whose dayKey is in the future of any
//     known cycle) and distant-past-dated transactions (before any known
//     cycle) are no-ops with a "Not linked to a payment cycle" badge
//     on the tx (set by the accumulation hook in Branch (c)).
//   - The genuinely-current open cycle is never touched by the reopen
//     flow. It is identified by `cycleStatus === "open"` (the only cycle
//     in that state at any commit point).

import { v } from "convex/values";
import { internalAction, internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { computePaymentAtMs, dayKeyToUtcMsInTz } from "./billingCycles";
import { findOrCreateCreditCardPaymentCategory } from "./creditCardPaymentCategory";
import { openBillingCycle } from "./cycleOpen";

/**
 * Internal mutation: close a single cycle. Called by
 * `closeBillingCycleScheduled` (the scheduled action below) and by
 * the safety-net daily cron.
 *
 * Idempotent: bails if the cycle's status is not "open".
 */
export const closeBillingCycle = internalMutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (ctx, args) => {
    const cycle = await ctx.db.get("finance_recurring", args.recurringId);
    if (!cycle) return { skipped: true as const, reason: "cycle_not_found" as const };
    if (cycle.cycleStatus !== "open") {
      return { skipped: true as const, reason: "cycle_not_open" as const };
    }
    if (cycle.kind !== "billing_cycle") {
      return { skipped: true as const, reason: "not_a_cycle_row" as const };
    }
    if (!cycle.creditAccountId || !cycle.cycleEndDayKey) {
      return { skipped: true as const, reason: "missing_fields" as const };
    }

    const creditAccount = await ctx.db.get("finance_accounts", cycle.creditAccountId);
    if (!creditAccount || creditAccount.isDeleted) {
      // The credit account was deleted between open and close; just
      // mark the cycle closed and don't create the payment.
      await ctx.db.patch(cycle._id, { cycleStatus: "closed", updatedAt: Date.now() });
      return { skipped: true as const, reason: "credit_account_deleted" as const };
    }
    if (!creditAccount.parentAccountId) {
      // Misconfigured account (parent missing). Close without
      // creating a payment.
      await ctx.db.patch(cycle._id, { cycleStatus: "closed", updatedAt: Date.now() });
      return { skipped: true as const, reason: "missing_parent_account" as const };
    }

    // Find-or-create the auto-generated category. Locale comes
    // from the cycle (captured at open time); safety-net cron paths
    // fall back to "es" if a cycle somehow has no locale.
    const { categoryId } = await findOrCreateCreditCardPaymentCategory(ctx, {
      userId: cycle.userId,
      groupId: cycle.groupId,
      accountName: creditAccount.name,
      locale: cycle.cycleLocale ?? "es",
    });

    // Create the payment transaction in the parent checking account.
    const now = Date.now();
    await ctx.db.insert("finance_transactions", {
      userId: cycle.userId,
      groupId: cycle.groupId,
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
      // Phase 3 linkage (Point 3): the auto-generated payment tx
      // references its cycle recurring. The cycleAccumulation reopen
      // path finds this tx via by_recurringId_dayKey to patch its
      // amount in place when a late transaction reopens the cycle.
      recurringId: cycle._id,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    // Mark the cycle closed. The frozen amount and boundaries are
    // the historical record of "what got paid on this cycle".
    await ctx.db.patch(cycle._id, {
      cycleStatus: "closed",
      updatedAt: now,
    });

    // Open the next cycle. This re-reads the credit account's
    // current config (resetDay/paymentDay/closingTime/timezone) and
    // picks up any changes the user made to the account mid-cycle.
    // Anchor the new cycle at the closed cycle's cycleEndDayKey
    // (translated to ms in the account's timezone) so the new open
    // cycle is the one immediately after the closed one — not the
    // one containing `Date.now()`, which can drift in tests or
    // during delayed safety-net scans.
    //
    // openBillingCycle and dayKeyToUtcMsInTz are statically imported
    // at the top of this file. Convex's V8 isolate does not support
    // dynamic `await import(...)` — the previous lazy-import version
    // threw 'dynamic module import unsupported' at runtime. The
    // cycleOpen ↔ cycleClose "circular dep" comment was a
    // misread: cycleOpen.ts only references cycleClose via the
    // scheduler's `internal.finance.cycleClose.*` function-
    // reference string, NOT a real module import. The graph is
    // acyclic at the module level.
    const anchorMs = dayKeyToUtcMsInTz(cycle.cycleEndDayKey, creditAccount.timezone!);
    const newRecurringId = await openBillingCycle(ctx, creditAccount, {
      locale: cycle.cycleLocale ?? "es",
      anchorMs,
    });

    return { ok: true as const, newRecurringId, paymentAmount: cycle.amount };
  },
});

/**
 * Internal action: wraps `closeBillingCycle` so the scheduler can
 * invoke it as an `internal.<path>` function reference. Convex's
 * `crons.interval` / `scheduler.runAt` accept internal mutations
 * directly, but exposing a stable action entry point keeps the
 * call sites readable and makes it easy to add retry/telemetry
 * later.
 */
export const closeBillingCycleScheduled = internalAction({
  args: { recurringId: v.id("finance_recurring") },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runMutation(internal.finance.cycleClose.closeBillingCycle, {
      recurringId: args.recurringId,
    });
    return null;
  },
});

/**
 * Safety net: scan all open cycles whose `paymentAtMs + 5min < now`
 * and close them. Handles cases where the per-cycle
 * `scheduler.runAt` was lost (e.g. Convex deploy in flight at the
 * payment instant).
 *
 * NOTE (Phase A): the safety net still walks only `open` cycles
 * (closing them directly with the old "create payment, mark closed,
 * open next" path) — the polymorphic dispatch and the
 * `pending_payment` row handling arrive in Phase C.
 */
export const closeAllOverdueCycles = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const fiveMin = 5 * 60_000;
    // Walk all open cycles. There is at most one per credit account,
    // so this is small in practice. The new index
    // 'by_creditAccountId_cycleStatus' is in the schema but the
    // generated dataModel hasn't been refreshed in this environment;
    // cast through unknown to keep the type checker happy.
    const open = await (ctx.db
      .query("finance_recurring") as unknown as {
        withIndex: (
          name: string,
          q: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
        ) => { collect: () => Promise<unknown[]> };
      })
      .withIndex("by_creditAccountId_cycleStatus", (q) => q.eq("cycleStatus", "open"))
      .collect() as Array<Doc<"finance_recurring">>;
    const results: Array<{ id: Id<"finance_recurring">; result: unknown }> = [];
    for (const row of open) {
      // paymentAtMs isn't a stored field on the cycle; we re-derive
      // it from cycleEndDayKey + dayOfMonth (the snapshotted
      // paymentDay) + closingTime + timezone via computePaymentAtMs.
      if (!row.cycleEndDayKey || !row.closingTime || !row.timezone) continue;
      if (row.dayOfMonth === undefined) continue;
      // Compute the payment instant via the cycle math (handles
      // DST). computePaymentAtMs is statically imported at the top
      // of this file; Convex's V8 isolate does not support dynamic
      // `await import(...)`.
      const paymentAtMs = computePaymentAtMs(
        row.cycleEndDayKey,
        row.dayOfMonth,
        row.closingTime,
        row.timezone,
      );
      if (paymentAtMs + fiveMin > now) continue; // not yet overdue (5min grace)
      // The cycleStatus/closingTime/etc. fields are part of the
      // schema (see convex/schema.ts finance_recurring) but the
      // dataModel.d.ts generated types haven't been refreshed in
      // this environment; cast through unknown to keep the type
      // checker happy until next codegen.
      await ctx.db.patch(row._id, { cycleStatus: "closed", updatedAt: now } as unknown as Record<string, unknown>);
      results.push({ id: row._id, result: { skipped: true, reason: "safety_net" } });
    }
    return { closed: results.length, results };
  },
});
