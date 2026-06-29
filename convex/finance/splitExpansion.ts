// ── Split expansion ────────────────────────────────────────────────────────
//
// Helper module for the new "split a single transaction into multiple
// category lines" feature. The data model is:
//
//   finance_transactions  (parent; one row per real bank movement)
//     .isSplit: true       (parent marker, set by the splits mutations)
//     .categoryId: null    (cleared at split time so it doesn't double-count)
//
//   finance_split_items   (children; one row per category line)
//     .transactionId       (FK back to the parent)
//     .userId              (the account owner's userId)
//     .order               (display order)
//     .amount
//     .categoryId
//     .savingId?           (optional finance_goals reference)
//     .note?
//
// Aggregators (dashboards, account balances, category breakdowns,
// budgetEngine, list queries) should call `expandSplits` to
// convert a list of parent transactions into a list of `ExpandedLine`s
// where each split parent is replaced by N child lines.
//
// Invariant: sum(child.amount) == parent.amount (validated at the
// mutation level with AMOUNT_TOLERANCE). A split parent with zero
// children contributes nothing — used as the "mid-edit, hide parent"
// behaviour.

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { GoalAllocation } from "./goalMath";
import { AMOUNT_TOLERANCE, type FinanceTransactionKind } from "./transactionHelpers";
import { type FinancePillar } from "./validators";

export const MAX_SPLIT_ITEMS_PER_PARENT = 50;

export type ExpandedLine = {
  /** Composite id: parent._id for non-splits, `${parentId}::${itemId}` for children. */
  id: string;
  parentId: Id<"finance_transactions">;
  /** Set for child lines; absent for non-split parents. */
  splitItemId?: Id<"finance_split_items">;
  amount: number;
  categoryId?: Id<"finance_categories">;
  /**
   * On child lines this is the saving from the `finance_split_items`
   * row (always `Id<"finance_goals">`). On non-split parent lines this
   * is the parent doc's `savingId` which the schema allows to be a
   * legacy `Id<"finance_savings">` or the newer `Id<"finance_goals">`.
   */
  savingId?: Id<"finance_goals"> | Id<"finance_savings">;
  accountId: Id<"finance_accounts">;
  toAccountId?: Id<"finance_accounts">;
  kind: FinanceTransactionKind;
  dayKey: string;
  occurredAt: number;
  pillar?: FinancePillar;
  goalAllocations?: GoalAllocation[];
  isSplitChild: boolean;
  parentName?: string;
  name?: string;
  // ── Parent-only fields, copied to every child line so aggregators
  // can iterate `ExpandedLine[]` without re-fetching the parent doc.
  loanId?: Id<"finance_loans">;
  recurringId?: Id<"finance_recurring">;
  storeId?: Id<"finance_stores">;
  splitGroupId?: string;
  splitStatus?: "draft" | "final";
  // Set by the credit-card cycle close (Phase 4) on the auto-generated
  // payment transaction in the checking account. The budget engine
  // uses this to skip the row so the individual card expenses aren't
  // double-counted. Also used as a soft-delete marker (deletedAt is
  // timestamp; falsy = not deleted) — `isBudgetedTransaction` checks
  // both.
  excludeFromBudget?: boolean;
  deletedAt?: number;
  // Informational flag for txs whose dayKey doesn't fall inside any
  // known billing cycle (e.g. historical back-dated, or future-dated).
  // Drives the "Not linked to a payment cycle" badge in the list.
  cycleAttributionStatus?: "unattributed";
  // Wall-clock time-of-day the user entered (HH:mm in device tz).
  // Informational only: the billing-cycle accumulation hook keys off
  // `dayKey`, not `transactionTime`. The string is preserved as-is
  // through to the client for display.
  transactionTime?: string;
};

/**
 * Batch-load split items for a set of parent transaction IDs.
 *
 * Uses the `by_transaction_order` index (transactionId, order) so each
 * parent requires a single bounded query. We do not paginate inside a
 * parent — the `MAX_SPLIT_ITEMS_PER_PARENT` cap is enforced at the
 * mutation level.
 */
export async function batchLoadSplitItems(
  ctx: QueryCtx,
  parentIds: ReadonlyArray<Id<"finance_transactions">>,
): Promise<Map<Id<"finance_transactions">, Doc<"finance_split_items">[]>> {
  const out = new Map<Id<"finance_transactions">, Doc<"finance_split_items">[]>();
  await Promise.all(
    parentIds.map(async (parentId) => {
      const items = await ctx.db
        .query("finance_split_items")
        .withIndex("by_transaction_order", (q) => q.eq("transactionId", parentId))
        .take(MAX_SPLIT_ITEMS_PER_PARENT + 1);
      if (items.length > MAX_SPLIT_ITEMS_PER_PARENT) {
        // Defensive: the mutation cap should prevent this, but if a legacy
        // write slipped through, truncate to the cap and log.
        console.warn(
          `LOG  [finance] splitItems_over_cap parentId=${parentId} count=${items.length}`,
        );
      }
      out.set(parentId, items.slice(0, MAX_SPLIT_ITEMS_PER_PARENT));
    }),
  );
  return out;
}

/**
 * Convert parent transactions into `ExpandedLine[]`. Each non-split
 * parent becomes one line. Each split parent is replaced by N child
 * lines (one per child). A split parent with zero children contributes
 * nothing — keeps list totals correct while a split is being edited.
 */
export function expandSplits(
  parents: ReadonlyArray<Doc<"finance_transactions">>,
  itemsByParent: ReadonlyMap<Id<"finance_transactions">, Doc<"finance_split_items">[]>,
): ExpandedLine[] {
  const out: ExpandedLine[] = [];
  for (const p of parents) {
    const items = itemsByParent.get(p._id);
    const commonFields = {
      accountId: p.accountId,
      ...(p.toAccountId ? { toAccountId: p.toAccountId } : {}),
      kind: p.kind,
      dayKey: p.dayKey,
      occurredAt: p.occurredAt,
      ...(p.pillar ? { pillar: p.pillar } : {}),
      ...(p.goalAllocations && p.goalAllocations.length > 0
        ? { goalAllocations: p.goalAllocations }
        : {}),
      ...(p.loanId ? { loanId: p.loanId } : {}),
      ...(p.recurringId ? { recurringId: p.recurringId } : {}),
      ...(p.storeId ? { storeId: p.storeId } : {}),
      ...(p.splitGroupId ? { splitGroupId: p.splitGroupId } : {}),
      ...(p.splitStatus ? { splitStatus: p.splitStatus } : {}),
      ...(p.excludeFromBudget ? { excludeFromBudget: true } : {}),
      ...(p.deletedAt !== undefined ? { deletedAt: p.deletedAt } : {}),
      ...(p.cycleAttributionStatus ? { cycleAttributionStatus: p.cycleAttributionStatus } : {}),
      ...(p.transactionTime ? { transactionTime: p.transactionTime } : {}),
      ...(p.name ? { name: p.name } : {}),
    };
    if (p.isSplit === true) {
      if (!items || items.length === 0) continue;
      for (const it of items) {
        out.push({
          id: `${p._id}::${it._id}`,
          parentId: p._id,
          splitItemId: it._id,
          amount: it.amount,
          ...(it.categoryId ? { categoryId: it.categoryId } : {}),
          ...(it.savingId ? { savingId: it.savingId } : {}),
          ...commonFields,
          isSplitChild: true,
          ...(p.name ? { parentName: p.name } : {}),
        });
      }
    } else {
      out.push({
        id: p._id,
        parentId: p._id,
        amount: p.amount,
        ...(p.categoryId ? { categoryId: p.categoryId } : {}),
        ...(p.savingId ? { savingId: p.savingId } : {}),
        ...commonFields,
        isSplitChild: false,
      });
    }
  }
  return out;
}

/**
 * Compute the sum of child amounts for a parent. Used by the mutation
 * validator before insert/update.
 */
export function sumSplitItems(items: ReadonlyArray<{ amount: number }>): number {
  let total = 0;
  for (const it of items) total += it.amount;
  return total;
}

/**
 * Validator for the items array passed to split mutations. Mirrors
 * the inline checks in `splits.ts` so tests and the UI can reuse the
 * exact same logic. Returns an error message on failure, or null on
 * success.
 */
export function validateSplitItemsShape(
  items: ReadonlyArray<{
    amount: number;
    categoryId: Id<"finance_categories">;
  }>,
  parentAmount: number,
): string | null {
  if (items.length < 2) return "split_min_lines";
  if (items.length > MAX_SPLIT_ITEMS_PER_PARENT) return "split_max_lines";
  for (const it of items) {
    if (!Number.isFinite(it.amount) || it.amount <= 0) return "split_amount_invalid";
  }
  const total = sumSplitItems(items);
  if (Math.abs(total - parentAmount) > AMOUNT_TOLERANCE) {
    return "split_sum_mismatch";
  }
  return null;
}

// ── Argument validators ────────────────────────────────────────────────────
//
// The validators are exported so `convex/finance/transactions.ts` and
// other modules can re-use them when declaring their own mutations
// that accept a split items array (e.g. a future "create with split"
// compound mutation).

export const splitItemInputValidator = v.object({
  amount: v.number(),
  categoryId: v.id("finance_categories"),
  savingId: v.optional(v.id("finance_goals")),
  note: v.optional(v.string()),
});

export const splitItemsInputValidator = v.array(splitItemInputValidator);
