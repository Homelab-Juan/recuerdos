import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { ensureDayKey } from "../shared/dateUtils";
import { type ScopeArgs } from "./scope";
import { listAllFinanceTransactions } from "./transactions";

const MAX_SCOPED_QUERY_ROWS = 300;

export type FinanceSavingData = {
  name: string;
  targetAmount: number;
  targetDate?: string;
};

function readSavingData(item: Doc<"finance_savings">): FinanceSavingData {
  return {
    name: item.name,
    targetAmount: item.targetAmount,
    ...(item.targetDate ? { targetDate: item.targetDate } : {}),
  };
}

export async function getFinanceSavings(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_savings">[]> {
  return await ctx.db
    .query("finance_savings")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_SCOPED_QUERY_ROWS);
}

export const createSavingGoal = mutation({
  args: {
    name: v.string(),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!(args.targetAmount > 0)) throw new Error("Objetivo invalido");
    if (args.targetDate) ensureDayKey(args.targetDate);

    const now = Date.now();
    const id = await ctx.db.insert("finance_savings", {
      userId,
      name: args.name.trim(),
      targetAmount: args.targetAmount,
      ...(args.targetDate ? { targetDate: args.targetDate } : {}),
      createdAt: now,
      updatedAt: now,
    });

    await bumpWatermark(ctx, userId);
    return { id };
  },
});

export const listSavingsStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const scopeArgs = { scope: args.scope };

    const [savingItems, transactions] = await Promise.all([
      getFinanceSavings(ctx, userId, scopeArgs),
      listAllFinanceTransactions(ctx, userId, scopeArgs),
    ]);

    const contributions = new Map<string, number>();

    for (const tx of transactions) {
      if (!(tx.kind === "expense" && tx.savingId)) continue;
      const key = tx.savingId as unknown as string;
      contributions.set(key, (contributions.get(key) ?? 0) + tx.amount);
    }

    return savingItems.map((saving) => {
      const data = readSavingData(saving);
      const totalSaved = contributions.get(saving._id as unknown as string) ?? 0;
      const progress = data.targetAmount > 0 ? Math.min(totalSaved / data.targetAmount, 1) : 0;

      return {
        savingId: saving._id,
        name: data.name,
        targetAmount: data.targetAmount,
        targetDate: data.targetDate,
        totalSaved,
        remaining: Math.max(data.targetAmount - totalSaved, 0),
        progress,
      };
    });
  },
});
