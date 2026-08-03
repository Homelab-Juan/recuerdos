import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { applyTransactionToSummaries } from "../finance/summaryTrigger";
import { movementForAccount } from "../finance/transactionHelpers";
import { applyTransactionDiffToCycles, applyTransactionToCreditCardCycle, type CycleAttributionTx } from "../finance/cycleAccumulation";

// ── Server trigger parity for sync-applied finance_transactions writes ──
//
// Doc 14: `applyChanges` writes `finance_transactions` through raw `ctx.db`
// calls, so the custom Convex trigger in `convex/finance/functions.ts` (which
// maintains `finance_account_balances` + `finance_monthly_summaries` on every
// direct mutation) never fires for them. This module reproduces that trigger's
// balance and summary maintenance (plus the cycle diff helpers from
// `cycleAccumulation.ts`) so the sync-applied insert/update/delete branches
// keep the three server-side derived stores exactly like
// createTransaction / updateTransaction / deleteTransaction do.
//
// The cycle helpers (`applyTransactionToCreditCardCycle` with sign +1/-1 and
// `applyTransactionDiffToCycles`) are the same functions the direct mutations
// call — this module only adds the old-doc → new-doc diff for balance and
// monthly-summary, which were never ported to the sync path before.

type AccountType = "checking" | "savings" | "investment" | "credit";

export function toCycleAttributionTx(
  doc: Doc<"finance_transactions">,
): CycleAttributionTx {
  return {
    _id: doc._id,
    accountId: doc.accountId,
    amount: doc.amount,
    kind: doc.kind,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    userId: doc.userId,
    cycleAttributionStatus: doc.cycleAttributionStatus,
  };
}

/**
 * Apply a sync-applied finance_transactions write to the two derived stores
 * the direct-mutation trigger maintains: `finance_account_balances` (a
 * movementForAccount diff across every affected account) and
 * `finance_monthly_summaries` (applyTransactionToSummaries' reverse-old /
 * apply-new diff). Pass the pre-write doc as `oldDoc` and the post-write doc
 * as `newDoc`; use `undefined` for the side that does not exist (insert has no
 * old, delete has no new).
 */
export async function maintainTransactionDerivedData(
  ctx: MutationCtx,
  oldDoc: Doc<"finance_transactions"> | undefined,
  newDoc: Doc<"finance_transactions"> | undefined,
): Promise<void> {
  // Pre-fetch account types for creditExpense computation and the
  // initial_balance balance sign — mirrors the trigger's accountTypeMap.
  const affectedAccountIds = new Set<Id<"finance_accounts">>();
  for (const doc of [oldDoc, newDoc]) {
    if (!doc) continue;
    affectedAccountIds.add(doc.accountId);
    if (doc.toAccountId) affectedAccountIds.add(doc.toAccountId);
  }
  const accountTypeMap = new Map<Id<"finance_accounts">, AccountType>();
  for (const accountId of affectedAccountIds) {
    const account = await ctx.db.get(accountId);
    if (account) accountTypeMap.set(accountId, account.type);
  }

  // ── 1. finance_account_balances — movementForAccount diff ────────────
  for (const accountId of affectedAccountIds) {
    const acctType = accountTypeMap.get(accountId);
    const before = oldDoc
      ? movementForAccount(
          oldDoc.amount,
          oldDoc.kind,
          accountId,
          oldDoc.accountId,
          oldDoc.toAccountId,
          acctType,
        )
      : 0;
    const after = newDoc
      ? movementForAccount(
          newDoc.amount,
          newDoc.kind,
          accountId,
          newDoc.accountId,
          newDoc.toAccountId,
          acctType,
        )
      : 0;
    const delta = after - before;
    if (delta === 0) continue;
    const existing = await ctx.db
      .query("finance_account_balances")
      .withIndex("by_account", (q) => q.eq("accountId", accountId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        movement: existing.movement + delta,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("finance_account_balances", {
        accountId,
        movement: delta,
        updatedAt: Date.now(),
      });
    }
  }

  // ── 2. finance_monthly_summaries (+ loan.totalPaid / saving.totalSaved) ─
  await applyTransactionToSummaries(ctx, oldDoc, newDoc, accountTypeMap);
}

/**
 * Full server trigger parity for one finance_transactions write: cycle
 * accumulation + balance + monthly summary. The cycle side reuses the exact
 * helpers the direct mutations call (insert → +1, delete → -1, update →
 * reverse-old / apply-new), and the balance/summary side is the diff above.
 */
export async function maintainTransactionWrite(
  ctx: MutationCtx,
  operation: "insert" | "update" | "delete",
  oldDoc: Doc<"finance_transactions"> | undefined,
  newDoc: Doc<"finance_transactions"> | undefined,
): Promise<void> {
  if (operation === "insert") {
    if (newDoc) {
      await applyTransactionToCreditCardCycle(ctx, toCycleAttributionTx(newDoc), +1);
      await maintainTransactionDerivedData(ctx, undefined, newDoc);
    }
  } else if (operation === "update") {
    if (oldDoc && newDoc) {
      await applyTransactionDiffToCycles(
        ctx,
        toCycleAttributionTx(oldDoc),
        toCycleAttributionTx(newDoc),
      );
      await maintainTransactionDerivedData(ctx, oldDoc, newDoc);
    }
  } else if (operation === "delete") {
    if (oldDoc) {
      await applyTransactionToCreditCardCycle(ctx, toCycleAttributionTx(oldDoc), -1);
      await maintainTransactionDerivedData(ctx, oldDoc, undefined);
    }
  }
}
