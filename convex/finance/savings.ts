import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { type ScopeArgs } from "./scope";

const MAX_SCOPED_QUERY_ROWS = 300;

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
