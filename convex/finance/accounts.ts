import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedAccess";
import { MAX_SCOPED_QUERY_ROWS } from "./transactionHelpers";

export type FinanceAccountData = {
  name: string;
  type: "checking" | "savings" | "investment" | "credit";
  currency: string;
  initialBalance: number;
  currentBalance: number;
  parentAccountId?: Id<"finance_accounts">;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

function dedupeById(rows: Doc<"finance_accounts">[]): Doc<"finance_accounts">[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export function readAccountData(item: Doc<"finance_accounts">): FinanceAccountData {
  return {
    name: item.name,
    type: item.type,
    currency: item.currency,
    initialBalance: item.initialBalance,
    currentBalance: item.currentBalance,
    parentAccountId: item.parentAccountId,
    creditLimit: item.creditLimit,
    paymentDay: item.paymentDay,
    resetDay: item.resetDay,
    installmentMonths: item.installmentMonths,
    interestRate: item.interestRate,
    closingTime: item.closingTime,
    timezone: item.timezone,
  };
}

export async function getFinanceAccounts(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
  existingSharedAccountIds?: Id<"finance_accounts">[],
): Promise<Doc<"finance_accounts">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (existingSharedAccountIds && normalizedScope.scope !== "shared") {
    const sharedAccounts = await Promise.all(
      existingSharedAccountIds.map((id) => ctx.db.get(id)),
    );
    const ownedRows = await getOwnedAccounts(ctx, userId);
    return dedupeById([...ownedRows, ...sharedAccounts.filter((a): a is Doc<"finance_accounts"> => a !== null )]);
  }

  if (normalizedScope.scope === "shared") {
    const snapshots = existingSharedSnapshots ?? await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return snapshots.flatMap((s) => (s.account ? [s.account] : []));
  }

  const [sharedSnapshots, ownedRows] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    getOwnedAccounts(ctx, userId),
  ]);

  const sharedAccounts = sharedSnapshots.flatMap((s) => (s.account ? [s.account] : []));
  return dedupeById([...ownedRows, ...sharedAccounts]);
}

/** Extracted helper: loads only the user's own accounts (no shared snapshots). */
async function getOwnedAccounts(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"finance_accounts">[]> {
  return await ctx.db
    .query("finance_accounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_SCOPED_QUERY_ROWS);
}
