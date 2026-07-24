import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getFinanceAccounts, readAccountData } from "./accounts";
import { normalizeScopeArgs } from "./scope";

export type CycleBoundaryRow = {
  cycleId: string;
  creditAccountId: string;
  accountName: string;
  cycleStartDayKey: string;
  cycleEndDayKey: string;
  cycleStatus: string;
};

export const listCycleBoundaries = query({
  args: {
    creditAccountId: v.optional(v.id("finance_accounts")),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
  },
  handler: async (ctx, args): Promise<CycleBoundaryRow[]> => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];

    // If a specific credit account is requested, verify the user can access it
    if (args.creditAccountId) {
      const account = await ctx.db.get(args.creditAccountId);
      if (!account || account.type !== "credit") return [];

      const cycles = await ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
          q.eq("creditAccountId", args.creditAccountId),
        )
        .collect();

      const data = readAccountData(account);
      return cycles
        .filter((c) => c.kind === "billing_cycle" && c.cycleStartDayKey && c.cycleEndDayKey)
        .map((c) => ({
          cycleId: c._id,
          creditAccountId: c.creditAccountId!,
          accountName: data.name,
          cycleStartDayKey: c.cycleStartDayKey!,
          cycleEndDayKey: c.cycleEndDayKey!,
          cycleStatus: c.cycleStatus ?? "unknown",
        }));
    }

    // No specific account: return boundaries for all reachable credit accounts
    const scopeArgs = normalizeScopeArgs({ scope: args.scope });
    const accounts = await getFinanceAccounts(ctx, userId, scopeArgs);
    const creditAccounts = accounts.filter((a) => a.type === "credit");
    if (creditAccounts.length === 0) return [];

    const allCycles = await Promise.all(
      creditAccounts.map(async (acc) => {
        const cycles = await ctx.db
          .query("finance_recurring")
          .withIndex("by_creditAccountId_cycleStartDayKey", (q) =>
            q.eq("creditAccountId", acc._id),
          )
          .collect();
        const data = readAccountData(acc);
        return cycles
          .filter((c) => c.kind === "billing_cycle" && c.cycleStartDayKey && c.cycleEndDayKey)
          .map((c) => ({
            cycleId: c._id,
            creditAccountId: c.creditAccountId!,
            accountName: data.name,
            cycleStartDayKey: c.cycleStartDayKey!,
            cycleEndDayKey: c.cycleEndDayKey!,
            cycleStatus: c.cycleStatus ?? "unknown",
          }));
      }),
    );

    return allCycles.flat();
  },
});
