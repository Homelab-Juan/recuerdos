// ── Open billing cycle queries (read surface) ────────────────────────────
//
// Powers the dashboard's "CRÉDITO" stat (the amount accumulated
// in each credit card's current open cycle) and any future
// per-cycle widgets. The accumulation hook
// (convex/finance/cycleAccumulation.ts) maintains the cycle's
// `amount` field as a denormalized running total; this file is
// the read side.
//
// Scope handling mirrors the rest of the project: `scope` is one
// of "personal" | "group" | "all" | "shared", and the cycle's
// credit account must be reachable through the active scope. We
// reuse `getFinanceAccounts` from accounts.ts to get the set of
// reachable credit accounts, then look up each one's open cycle
// via the `by_creditAccountId_cycleStatus` index.

import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getFinanceAccounts,
  readAccountData,
} from "./accounts";
import { getUserGroupIds, normalizeScopeArgs } from "./scope";

export type OpenBillingCycleRow = {
  /** The open cycle's own id. */
  id: string;
  /** The credit account this cycle belongs to. */
  creditAccountId: string;
  /** The credit account's display name (for the dashboard label). */
  accountName: string;
  /** Currency the cycle is denominated in (mirrors the account). */
  currency: string;
  /** The denormalized running total maintained by the accumulation hook. */
  amount: number;
  /** Inclusive start of the cycle's date range (the reset day). */
  cycleStartDayKey: string;
  /** Exclusive end of the cycle's date range. */
  cycleEndDayKey: string;
  /** ISO 3166-1 alpha-2 / IANA tz captured at open time. */
  timezone: string | undefined;
  /** Wall-clock close time (HH:mm) in the cycle's timezone. */
  closingTime: string | undefined;
};

export const listOpenBillingCycles = query({
  args: {
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = normalizeScopeArgs({
      scope: args.scope,
      groupId: args.groupId,
    });

    // Reachable credit accounts in the active scope. We narrow
    // the cycle lookup to this set so a cycle belonging to an
    // account the user can no longer see (e.g. left group) is
    // not surfaced.
    const accounts = await getFinanceAccounts(
      ctx,
      userId,
      userGroupIds,
      scopeArgs,
    );
    const creditAccounts = accounts.filter((a) => a.type === "credit");
    if (creditAccounts.length === 0) return [];

    // Look up each credit account's open cycle in parallel. At most
    // one open cycle per account at any commit point (the close +
    // reopen flow is atomic). Indexes on (creditAccountId,
    // cycleStatus) make this O(1) per account.
    const openCycles = await Promise.all(
      creditAccounts.map((account) =>
        ctx.db
          .query("finance_recurring")
          .withIndex("by_creditAccountId_cycleStatus", (q) =>
            q.eq("creditAccountId", account._id).eq("cycleStatus", "open"),
          )
          .first(),
      ),
    );
    const rows: OpenBillingCycleRow[] = [];
    for (let i = 0; i < creditAccounts.length; i++) {
      const openCycle = openCycles[i];
      if (!openCycle) continue;
      const account = creditAccounts[i];
      const data = readAccountData(account);
      rows.push({
        id: openCycle._id,
        creditAccountId: account._id,
        accountName: data.name,
        currency: data.currency,
        amount: openCycle.amount,
        cycleStartDayKey: openCycle.cycleStartDayKey ?? "",
        cycleEndDayKey: openCycle.cycleEndDayKey ?? "",
        timezone: data.timezone,
        closingTime: data.closingTime,
      });
    }
    return rows;
  },
});
