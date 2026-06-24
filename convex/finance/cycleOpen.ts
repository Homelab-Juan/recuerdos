// ── Billing cycle opening ─────────────────────────────────────────────────
//
// `openBillingCycle` ALWAYS inserts a new `finance_recurring` row. It
// does NOT mutate an existing one. See the header comment in
// cycleClose.ts for the full rationale. The summary: the previous
// cycle is a frozen history record; the new cycle starts at amount=0
// and accumulates fresh. Each new row captures the account's current
// resetDay/paymentDay/closingTime/timezone at the moment of opening
// so a mid-cycle user edit to the account does not shift the
// already-scheduled close.

import { v } from "convex/values";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { getCycleForDate } from "./billingCycles";
import { findOrCreateCyclePlaceholderCategory } from "./cyclePlaceholderCategory";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, type ScopeArgs } from "./scope";
import { requireAccessibleAccount } from "./transactionHelpers";

const CLOSING_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export type OpenCycleArgs = {
  locale: "es" | "en";
  /**
   * Optional anchor for the cycle math. Default: `Date.now()`. The
   * cycle close path passes the closed cycle's `cycleEndDayKey`
   * translated to ms in the account's timezone, so the new open
   * cycle is the one immediately after the closed one — not the
   * one containing the test's "now" (which can drift if the close
   * is invoked in a test or with significant delay).
   */
  anchorMs?: number;
};

/**
 * Inserts a new `kind: "billing_cycle"` row with `cycleStatus: "open"`
 * for the given credit account and schedules the reset event via
 * `ctx.scheduler.runAt(resetAtMs, ...)`. The close (payment) event
 * is scheduled by the reset mutation when it fires — see
 * `convex/finance/cycleClose.ts` for the lifecycle. Idempotent only
 * at the at-most-one-open-cycle invariant: if there's already an
 * open cycle for the account, returns it without inserting a
 * second one.
 *
 * Throws if the account is not `type === "credit"` or if any of the
 * cycle-config fields are missing/invalid. The caller is expected to
 * have set the account's `closingTime` and `timezone` (either at
 * creation time, or in the settings UI before opening).
 */
export async function openBillingCycle(
  ctx: MutationCtx,
  account: Doc<"finance_accounts">,
  args: OpenCycleArgs,
): Promise<Id<"finance_recurring">> {
  if (account.type !== "credit") {
    throw new Error("openBillingCycle called on a non-credit account");
  }
  if (account.resetDay === undefined || account.paymentDay === undefined) {
    throw new Error("Account is missing resetDay or paymentDay");
  }
  if (account.closingTime === undefined) {
    throw new Error("Account is missing closingTime");
  }
  if (account.timezone === undefined) {
    throw new Error("Account is missing timezone");
  }
  if (!CLOSING_TIME_REGEX.test(account.closingTime)) {
    throw new Error(`Invalid closingTime on account: ${account.closingTime}`);
  }

  // At-most-one-open-cycle guard. If there's already an open cycle
  // for this account, return it. (Safety; the close + reopen flow
  // is atomic so this should not be reachable from normal use.)
  const openCycle = await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStatus", (q) =>
      q.eq("creditAccountId", account._id).eq("cycleStatus", "open"))
    .first();
  if (openCycle) return openCycle._id;

  // The cycle's boundaries, resetAtMs, and paymentAtMs depend on the
  // account's current resetDay/paymentDay/closingTime/timezone,
  // computed in the cycle math module. Use the caller-provided
  // anchor (e.g. the reset's cycleEndDayKey translated to ms) so
  // the new cycle is the one immediately after the previous one's
  // reset boundary.
  const cycleConfig = {
    resetDay: account.resetDay,
    paymentDay: account.paymentDay,
    closingTime: account.closingTime,
    timezone: account.timezone,
  };
  const anchorMs = args.anchorMs ?? Date.now();
  const cycle = getCycleForDate(cycleConfig, anchorMs);

  if (!account.parentAccountId) {
    throw new Error("Credit account is missing parentAccountId");
  }
  // We need a categoryId for the recurring row. The cycle recurring
  // never produces a user-facing transaction; the category is just
  // there to satisfy the schema. Pick the user's first non-deleted,
  // non-system category if they have one. If they have none, auto-
  // create a hidden "Other" / "Otros" placeholder so the schema is
  // satisfied. The placeholder is flagged isSystem: true and is
  // filtered from the user's category UI by getFinanceCategories
  // (convex/finance/categories.ts).
  const userCategory = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q) =>
      q.eq("userId", account.userId).eq("isDeleted", false))
    .filter((q) => q.neq(q.field("isSystem"), true))
    .first();
  const categoryId = userCategory
    ? userCategory._id
    : (await findOrCreateCyclePlaceholderCategory(ctx, {
        userId: account.userId,
        groupId: account.groupId,
        locale: args.locale,
      })).categoryId;

  const now = Date.now();
  const cycleId = await ctx.db.insert("finance_recurring", {
    userId: account.userId,
    groupId: account.groupId,
    accountId: account.parentAccountId, // defensive; the auto-recurring cron skips kind="billing_cycle"
    categoryId,
    name: `Cycle ${cycle.cycleStartDayKey} → ${cycle.cycleEndDayKey}`,
    amount: 0,
    kind: "billing_cycle",
    frequency: "monthly",
    dayOfMonth: account.paymentDay,
    hour: Number(account.closingTime.split(":")[0]),
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    cycleStatus: "open",
    cycleStartDayKey: cycle.cycleStartDayKey,
    cycleEndDayKey: cycle.cycleEndDayKey,
    closingTime: account.closingTime,
    timezone: account.timezone,
    cycleLocale: args.locale,
    creditAccountId: account._id,
  });

  // Schedule the per-cycle one-shot RESET event at resetAtMs. The
  // reset (resetAndOpenNext) transitions the cycle to
  // pending_payment AND opens the next cycle AND schedules the
  // close at paymentAtMs. We do NOT schedule the close here —
  // the reset owns that scheduling so the same-instant case
  // (Case B in the Phase A design notes) is handled
  // deterministically: the reset runs first, the close runs
  // second and sees a `pending_payment` row.
  //
  // The scheduler is Convex's primitive for at-or-after this
  // exact instant; it survives deploys. The function reference
  // is from `internal` (statically known) so we don't need a
  // dynamic import — the cycleOpen ↔ cycleClose circular dep is
  // broken by the action wrapper in cycleClose.ts.
  await ctx.scheduler.runAt(
    cycle.resetAtMs,
    internal.finance.cycleClose.resetAndOpenNextScheduled,
    { recurringId: cycleId },
  );

  return cycleId;
}

/**
 * Returns true if there is at least one open cycle for the given
 * credit account. Used by `updateAccount` to surface a "config
 * changed mid-cycle" signal to the user (Phase 5).
 */
export async function hasOpenCycle(
  ctx: { db: MutationCtx["db"] },
  creditAccountId: Id<"finance_accounts">,
): Promise<boolean> {
  const open = await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStatus", (q) =>
      q.eq("creditAccountId", creditAccountId).eq("cycleStatus", "open"))
    .first();
  return open !== null;
}

// Public mutation: open the first cycle for a credit account.
// Called from createAccount (Phase 5 will wire the account creation
// flow). For now, expose as a manual-triggerable mutation for the
// tests and the safety-net cron.
export const openFirstCycleForAccount = internalMutation({
  args: {
    accountId: v.id("finance_accounts"),
    locale: v.union(v.literal("es"), v.literal("en")),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get("finance_accounts", args.accountId);
    if (!account) throw new Error("Account not found");
    const id = await openBillingCycle(ctx, account, { locale: args.locale });
    return { recurringId: id };
  },
});

// Re-export the scope/auth types so the close file can import them
// without a second copy of the import graph.
export type { ScopeArgs };
export { requireAuth };
export { requireAccessibleAccount };
