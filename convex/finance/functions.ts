import { customCtx, customMutation } from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import type { DataModel, Doc, Id } from "../_generated/dataModel";
import {
    internalMutation as rawInternalMutation,
    mutation as rawMutation,
} from "../_generated/server";

/**
 * Signed contribution of a transaction to a given account's balance.
 * Mirrors applyTransactionToAccountBalance in dashboard.ts but operates on
 * the raw doc so it can run inside a DB trigger. Soft-deleted rows count as 0.
 */
function movementForAccount(tx: Doc<"finance_transactions">, accountId: Id<"finance_accounts">): number {
  if (tx.deletedAt) return 0;
  if (tx.kind === "transfer") {
    if (tx.accountId === accountId) return -tx.amount;
    if (tx.toAccountId === accountId) return tx.amount;
    return 0;
  }
  if (tx.accountId !== accountId) return 0;
  if (tx.kind === "initial_balance") return tx.amount;
  if (tx.kind === "income") return tx.amount;
  return -tx.amount;
}

const triggers = new Triggers<DataModel>();

triggers.register("finance_transactions", async (ctx, change) => {
  const oldDoc = change.oldDoc;
  const newDoc = change.newDoc;
  // Accounts whose balance may shift: old + new account/toAccount.
  const affected = new Set<Id<"finance_accounts">>();
  for (const doc of [oldDoc, newDoc]) {
    if (!doc) continue;
    affected.add(doc.accountId);
    if (doc.toAccountId) affected.add(doc.toAccountId);
  }
  for (const accountId of affected) {
    const before = oldDoc ? movementForAccount(oldDoc, accountId) : 0;
    const after = newDoc ? movementForAccount(newDoc, accountId) : 0;
    const delta = after - before;
    if (delta === 0) continue;
    const existing = await ctx.db
      .query("finance_account_balances")
      .withIndex("by_account", (q) => q.eq("accountId", accountId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { movement: existing.movement + delta, updatedAt: Date.now() });
    } else {
      await ctx.db.insert("finance_account_balances", { accountId, movement: delta, updatedAt: Date.now() });
    }
  }
});

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
export const internalMutation = customMutation(rawInternalMutation, customCtx(triggers.wrapDB));
