import { customCtx, customMutation } from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import type { DataModel, Doc, Id } from "../_generated/dataModel";
import {
    internalMutation as rawInternalMutation,
    mutation as rawMutation,
} from "../_generated/server";
import { applyTransactionToSummaries } from "./summaryTrigger";
import { movementForAccount } from "./transactionHelpers";

const triggers = new Triggers<DataModel>();

triggers.register("finance_transactions", async (ctx, change) => {
  const oldDoc = change.oldDoc;
  const newDoc = change.newDoc;

  // Pre-fetch account types for creditExpense computation.
  const affectedAccountIds = new Set<Id<"finance_accounts">>();
  for (const doc of [oldDoc, newDoc]) {
    if (!doc) continue;
    affectedAccountIds.add(doc.accountId);
    if (doc.toAccountId) affectedAccountIds.add(doc.toAccountId);
  }
  const accountTypeMap = new Map<Id<"finance_accounts">, "checking" | "savings" | "investment" | "credit">();
  for (const accountId of affectedAccountIds) {
    const account = await ctx.db.get(accountId);
    if (account ) {
      accountTypeMap.set(accountId, account.type);
    }
  }

  // ── 1. Update finance_account_balances (existing behavior) ────────────
  for (const accountId of affectedAccountIds) {
    const acctType = accountTypeMap.get(accountId);
    const before = oldDoc
      ? movementForAccount(oldDoc.amount, oldDoc.kind, accountId, oldDoc.accountId, oldDoc.toAccountId, acctType)
      : 0;
    const after = newDoc
      ? movementForAccount(newDoc.amount, newDoc.kind, accountId, newDoc.accountId, newDoc.toAccountId, acctType)
      : 0;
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

  // ── 2. Update monthly summaries + loan/saving totals ────────────────
  // The trigger can pass null for docs that were deleted; convert to undefined.
  await applyTransactionToSummaries(
    ctx,
    oldDoc ?? undefined,
    newDoc ?? undefined,
    accountTypeMap,
  );
});

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
export const internalMutation = customMutation(rawInternalMutation, customCtx(triggers.wrapDB));
