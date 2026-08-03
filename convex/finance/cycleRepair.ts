// ── Billing-cycle repair: ensure every credit account has an open cycle ───
//
// Root-cause fix for the "credit-card reset never fired" incident: account
// creation never opened the account's first billing cycle, so the reset
// transition (`resetAndOpenNext`) and its safety-net cron had nothing to
// act on.
//
// Two entry points:
//   1. `ensureCreditCardCycle` — called from the sync `applyChanges`
//      finance_accounts insert branch (and from the public mutation below).
//      For a fresh credit account with no prior card transactions it opens
//      the current cycle (and schedules its reset). For an account that
//      predates cycle support (card transactions exist before the current
//      cycle boundary) it first reconstructs the missed closed cycle + its
//      auto payment, then opens the current cycle. Idempotent: any existing
//      open cycle short-circuits, and reconstruction only ever runs once
//      (any pre-existing billing_cycle row skips it).
//   2. `repairBillingCycle` — public, owner-only mutation behind the
//      Accounts screen's "Repair billing cycle" action. Calls the same
//      ensure logic and also walks overdue open / pending cycles so a
//      manual invocation is never a silent no-op.

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import {
  computePaymentAtMs,
  dayKeyToUtcMsInTz,
  getCycleForDate,
  type Cycle,
} from "./billingCycles";
import { createAutoPaymentTransaction } from "./cycleClose";
import { openBillingCycle } from "./cycleOpen";
import { findOrCreateCyclePlaceholderCategory } from "./cyclePlaceholderCategory";
import { adjustCreditAccountBalance } from "./transactionHelpers";
import { internalMutation, mutation } from "./functions";
import { bumpWatermark } from "../sync/watermark";

const FIVE_MIN = 5 * 60_000;

type CycleConfig = {
  resetDay: number;
  paymentDay: number;
  closingTime: string;
  timezone: string;
};

/**
 * The two cycles relevant to a repair: `current` is the cycle containing
 * now (the one that should be open), `previous` is the cycle that
 * immediately precedes it (the one a missed reset would have closed).
 */
async function resolveAnchorCycles(
  ctx: MutationCtx,
  account: Doc<"finance_accounts">,
  config: CycleConfig,
): Promise<{ current: Cycle; previous: Cycle }> {
  const current = getCycleForDate(config, Date.now());
  // The instant just before the current cycle's start belongs to the
  // previous (half-open) cycle. Cycles are [start, end) so 00:00 local on
  // the start day minus 1ms resolves to the cycle that ended there.
  const prevAnchorMs = dayKeyToUtcMsInTz(current.cycleStartDayKey, config.timezone) - 1;
  const previous = getCycleForDate(config, prevAnchorMs);
  return { current, previous };
}

/**
 * Pick the categoryId anchor for a billing_cycle row, mirroring
 * `openBillingCycle`'s selection: the user's first non-system category,
 * or an auto-created hidden placeholder when they have none.
 */
async function resolveCycleCategory(
  ctx: MutationCtx,
  account: Doc<"finance_accounts">,
  locale: "es" | "en",
): Promise<Id<"finance_categories">> {
  const userCategory = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId", (q) => q.eq("userId", account.userId))
    .filter((q) => q.neq(q.field("isSystem"), true))
    .first();
  if (userCategory) return userCategory._id;
  const { categoryId } = await findOrCreateCyclePlaceholderCategory(ctx, {
    userId: account.userId,
    locale,
  });
  return categoryId;
}

export type EnsureCycleResult =
  | {
      status: "current";
      cycleId: Id<"finance_recurring">;
      cycleStartDayKey: string;
      cycleEndDayKey: string;
      resetAtMs: number;
    }
  | {
      status: "opened";
      cycleId: Id<"finance_recurring">;
      cycleStartDayKey: string;
      cycleEndDayKey: string;
      resetAtMs: number;
    }
  | {
      status: "reconstructed";
      closedCycleId: Id<"finance_recurring">;
      paymentTxId: Id<"finance_transactions">;
      paymentAmount: number;
      cycleId: Id<"finance_recurring">;
      cycleStartDayKey: string;
      cycleEndDayKey: string;
      resetAtMs: number;
    }
  | { status: "missing_config" };

function cycleResult(
  row: Doc<"finance_recurring">,
  status: "current" | "opened",
): EnsureCycleResult {
  const resetAtMs =
    row.cycleEndDayKey && row.timezone
      ? dayKeyToUtcMsInTz(row.cycleEndDayKey, row.timezone)
      : 0;
  return {
    status,
    cycleId: row._id,
    cycleStartDayKey: row.cycleStartDayKey ?? "",
    cycleEndDayKey: row.cycleEndDayKey ?? "",
    resetAtMs,
  };
}

/**
 * Ensure a credit account has an open billing cycle, reconstructing one
 * missed closed cycle (with its auto payment) when the account predates
 * cycle support. Idempotent and safe to call on every account write:
 * an existing open cycle short-circuits, and a pre-existing closed cycle
 * prevents a second reconstruction.
 */
export async function ensureCreditCardCycle(
  ctx: MutationCtx,
  account: Doc<"finance_accounts">,
  locale: "es" | "en",
): Promise<EnsureCycleResult> {
  if (account.type !== "credit") return { status: "missing_config" };
  if (
    account.resetDay === undefined ||
    account.paymentDay === undefined ||
    account.closingTime === undefined ||
    account.timezone === undefined
  ) {
    return { status: "missing_config" };
  }

  const openCycle = await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStatus", (q) =>
      q.eq("creditAccountId", account._id).eq("cycleStatus", "open"),
    )
    .first();
  if (openCycle) return cycleResult(openCycle, "current");

  const config: CycleConfig = {
    resetDay: account.resetDay,
    paymentDay: account.paymentDay,
    closingTime: account.closingTime,
    timezone: account.timezone,
  };
  const { current, previous } = await resolveAnchorCycles(ctx, account, config);

  // History already exists for this card (closed cycles from a prior
  // reconstruction or the normal lifecycle): never reconstruct again —
  // just open the current cycle.
  const anyCycle = await ctx.db
    .query("finance_recurring")
    .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
      q.eq("creditAccountId", account._id),
    )
    .first();
  if (anyCycle) {
    const opened = await openBillingCycle(ctx, account, { locale });
    const row = await ctx.db.get("finance_recurring", opened);
    if (!row) return { status: "missing_config" };
    return cycleResult(row, "opened");
  }

  // Sum the card's expense/initial_balance transactions inside the missed
  // previous cycle — the same arithmetic cycleAccumulation uses.
  const priorTxs = await ctx.db
    .query("finance_transactions")
    .withIndex("by_account_day", (q) =>
      q.eq("accountId", account._id).gte("dayKey", previous.cycleStartDayKey),
    )
    .filter((q) => q.lt(q.field("dayKey"), previous.cycleEndDayKey))
    .collect();
  const cycleAmount = priorTxs
    .filter((tx) => tx.kind === "expense" || tx.kind === "initial_balance")
    .reduce((sum, tx) => sum + tx.amount, 0);

  if (cycleAmount <= 0) {
    // Fresh account with no card activity yet: just open the current cycle.
    const opened = await openBillingCycle(ctx, account, { locale });
    const row = await ctx.db.get("finance_recurring", opened);
    if (!row) return { status: "missing_config" };
    return cycleResult(row, "opened");
  }

  if (!account.parentAccountId) return { status: "missing_config" };

  // Reconstruct the missed cycle as a frozen closed record.
  const categoryId = await resolveCycleCategory(ctx, account, locale);
  const now = Date.now();
  const closedCycleId = await ctx.db.insert("finance_recurring", {
    userId: account.userId,
    accountId: account.parentAccountId,
    categoryId,
    name: `Cycle ${previous.cycleStartDayKey} → ${previous.cycleEndDayKey}`,
    amount: cycleAmount,
    kind: "billing_cycle",
    frequency: "monthly",
    dayOfMonth: account.paymentDay,
    hour: Number(account.closingTime.split(":")[0]),
    isActive: true,
    createdAt: now,
    updatedAt: now,
    cycleStatus: "closed",
    cycleStartDayKey: previous.cycleStartDayKey,
    cycleEndDayKey: previous.cycleEndDayKey,
    closingTime: account.closingTime,
    timezone: account.timezone,
    cycleLocale: locale,
    creditAccountId: account._id,
  });
  const closedCycle = await ctx.db.get("finance_recurring", closedCycleId);
  if (!closedCycle) throw new Error("cycleRepair: failed to read reconstructed cycle");

  // The missed auto payment, created through the same contract as a
  // normal cycle close (expense in the parent checking account, linked
  // back to the cycle). Trigger handles the checking-side debit; we then
  // credit the card's debt so checkingMinusCreditBalance stays neutral.
  const paymentTxId = await createAutoPaymentTransaction(ctx, closedCycle, account);
  await adjustCreditAccountBalance(ctx, account._id, cycleAmount);

  // Open the current cycle anchored exactly at the previous cycle's end.
  const opened = await openBillingCycle(ctx, account, {
    locale,
    anchorMs: dayKeyToUtcMsInTz(previous.cycleEndDayKey, account.timezone!),
  });

  await bumpWatermark(ctx, account.userId);

  const row = await ctx.db.get("finance_recurring", opened);
  const result: EnsureCycleResult = {
    status: "reconstructed",
    closedCycleId,
    paymentTxId,
    paymentAmount: cycleAmount,
    cycleId: opened,
    cycleStartDayKey: row?.cycleStartDayKey ?? current.cycleStartDayKey,
    cycleEndDayKey: row?.cycleEndDayKey ?? current.cycleEndDayKey,
    resetAtMs: row?.cycleEndDayKey
      ? dayKeyToUtcMsInTz(row.cycleEndDayKey, account.timezone!)
      : 0,
  };
  return result;
}

/**
 * Public, owner-only repair. Idempotent; never forces a premature reset:
 * an open cycle that is not yet due is left untouched and reported as
 * "current". Overdue open cycles run the normal reset transition and
 * overdue pending_payment cycles run the normal close transition — the
 * same code paths the per-cycle scheduler and safety-net cron use.
 */
export type RepairBillingCycleResult =
  | {
      status: "current";
      cycleId: Id<"finance_recurring">;
      cycleStartDayKey: string;
      cycleEndDayKey: string;
      resetAtMs: number;
    }
  | { status: "pending_payment"; cycleId: Id<"finance_recurring"> }
  | { status: "reset"; cycleId: Id<"finance_recurring">; result: unknown }
  | { status: "closed"; cycleId: Id<"finance_recurring">; result: unknown }
  | { status: "not_credit" }
  | EnsureCycleResult;

export const repairBillingCycle = mutation({
  args: { accountId: v.id("finance_accounts") },
  handler: async (ctx, args): Promise<RepairBillingCycleResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError({ code: "unauthenticated" });

    const account = await ctx.db.get("finance_accounts", args.accountId);
    if (!account) throw new ConvexError({ code: "not_found" });
    if (account.userId !== userId) throw new ConvexError({ code: "no_access" });
    if (account.type !== "credit") return { status: "not_credit" };

    const openCycle = await ctx.db
      .query("finance_recurring")
      .withIndex("by_creditAccountId_cycleStatus", (q) =>
        q.eq("creditAccountId", account._id).eq("cycleStatus", "open"),
      )
      .first();

    // 1. Open cycle exists. Only act if its reset is overdue (parity with
    //    the safety-net cron); otherwise report the current state.
    if (openCycle) {
      const resetAtMs =
        openCycle.cycleEndDayKey && openCycle.timezone
          ? dayKeyToUtcMsInTz(openCycle.cycleEndDayKey, openCycle.timezone)
          : null;
      if (resetAtMs !== null && resetAtMs + FIVE_MIN < Date.now()) {
        const result: unknown = await ctx.runMutation(
          internal.finance.cycleClose.resetAndOpenNext,
          { recurringId: openCycle._id },
        );
        return { status: "reset", cycleId: openCycle._id, result };
      }
      return {
        status: "current",
        cycleId: openCycle._id,
        cycleStartDayKey: openCycle.cycleStartDayKey ?? "",
        cycleEndDayKey: openCycle.cycleEndDayKey ?? "",
        resetAtMs: resetAtMs ?? 0,
      };
    }

    // 2. No open cycle, but a pending_payment cycle is overdue → close it.
    const pendingCycle = await ctx.db
      .query("finance_recurring")
      .withIndex("by_creditAccountId_cycleStatus", (q) =>
        q.eq("creditAccountId", account._id).eq("cycleStatus", "pending_payment"),
      )
      .first();
    if (pendingCycle) {
      if (
        pendingCycle.cycleEndDayKey &&
        pendingCycle.closingTime &&
        pendingCycle.timezone &&
        pendingCycle.dayOfMonth !== undefined
      ) {
        const paymentAtMs = computePaymentAtMs(
          pendingCycle.cycleEndDayKey,
          pendingCycle.dayOfMonth,
          pendingCycle.closingTime,
          pendingCycle.timezone,
        );
        if (paymentAtMs + FIVE_MIN < Date.now()) {
          const result: unknown = await ctx.runMutation(
            internal.finance.cycleClose.closePendingCycle,
            { recurringId: pendingCycle._id },
          );
          return { status: "closed", cycleId: pendingCycle._id, result };
        }
      }
      return { status: "pending_payment", cycleId: pendingCycle._id };
    }

    // 3. No cycle at all → ensure (reconstruct + open, or fresh open).
    return await ensureCreditCardCycle(ctx, account, "es");
  },
});

/**
 * Admin/CLI-only entry point for the sync path and one-off repairs. Runs
 * `ensureCreditCardCycle` with no caller identity — used by `npx convex run`
 * and internal tooling, NOT callable from clients (internalMutation).
 */
export const ensureCycleForAccount = internalMutation({
  args: { accountId: v.id("finance_accounts") },
  handler: async (ctx, args): Promise<EnsureCycleResult> => {
    const account = await ctx.db.get("finance_accounts", args.accountId);
    if (!account) throw new ConvexError({ code: "not_found" });
    return await ensureCreditCardCycle(ctx, account, "es");
  },
});
