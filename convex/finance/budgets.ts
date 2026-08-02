// ── Budgets CRUD ────────────────────────────────────────────────────────────
//
// First-class budgets: a budget is a named container that owns a set of
// `finance_budget_rules`. The engine (`getBudgetTree`,
// `getPillarBubbleView`, `getBudgetTreeForYear`) reads the user's
// active budget (set on `users.activeBudgetId`); rules are filtered by
// `budgetId` at the engine layer (PR 2).
//
// Sharing: a `social_share_grants` row with `entityType: "budget"`
// surfaces the budget to the grantee with write access. The cascade
// (see `shareTraversal.resolveBudgetRootVisibleEntities` in PR 3)
// pulls in the rules and the categories those rules reference.
//
// The active state lives on `users.activeBudgetId` (in the DB) so it
// syncs across devices; it's one-per-user, enforced by the schema's
// row-key uniqueness on `users._id`.

import { query } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAuth } from "../authHelpers";
import { listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN } from "./access";

const MAX_USER_BUDGETS = 100;

/**
 * Returns the user's non-deleted budgets. Sorted by `createdAt` asc
 * so the oldest is first in the list (the "Mi presupuesto" default
 * sits at the top).
 *
 * Includes both the user's own budgets AND budgets shared with the
 * user via `social_share_grants` with `entityType: "budget"`. The
 * shared budgets are marked with `isShared: true` in the response
 * shape (a tagged union) so the UI can show a "shared by X" label.
 *
 * PR 3 extension: the share contract for budgets (see
 * `shareTraversal.resolveBudgetRootVisibleEntities` and the
 * corresponding snapshot branch in `loadSharedFinanceSnapshots`).
 * The cascade is "B sees the budget as if it were theirs": the
 * grantee can read and write the budget, its rules, and the
 * categories those rules reference.
 */
export const listBudgets = query({
  args: {},
  handler: async (ctx): Promise<Array<Doc<"finance_budgets"> & { isShared: boolean; sharedFrom?: Id<"users">; sharedFromName?: string }>> => {
    const userId = await requireAuth(ctx);
    const [ownedRows, grantRows] = await Promise.all([
      ctx.db
        .query("finance_budgets")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(MAX_USER_BUDGETS),
      listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN),
    ]);
    const ownBudgets = ownedRows
      
      .map((b) => ({ ...b, isShared: false as const }));

    // Find budget-root grants and load the referenced budget docs.
    const sharedBudgetIds = new Set<Id<"finance_budgets">>();
    for (const g of grantRows) {
      if (g.resourceType !== "budget") continue;
      sharedBudgetIds.add(g.resourceId as Id<"finance_budgets">);
    }
    const sharedBudgetDocs = (await Promise.all(
      Array.from(sharedBudgetIds).map((id) => ctx.db.get(id)),
    )).filter((b): b is Doc<"finance_budgets"> => b !== null );
    // Filter out budgets the user already owns (a self-share is
    // possible but should not surface as "shared").
    const rawSharedBudgets = sharedBudgetDocs.filter(
      (b) => b.userId !== userId,
    );

    // Resolve owner names in a single parallel batch.
    const ownerIds = [...new Set(rawSharedBudgets.map((b) => b.userId))];
    const ownerDocs = await Promise.all(ownerIds.map((id) => ctx.db.get(id)));
    const ownerNameById = new Map<Id<"users">, string>();
    for (let i = 0; i < ownerIds.length; i++) {
      const doc = ownerDocs[i];
      if (doc) ownerNameById.set(ownerIds[i], doc.name ?? doc.email ?? ownerIds[i]);
    }

    const sharedBudgets = rawSharedBudgets.map((b) => ({
      ...b,
      isShared: true as const,
      sharedFrom: b.userId,
      sharedFromName: ownerNameById.get(b.userId),
    }));

    return [...ownBudgets, ...sharedBudgets].sort(
      (a, b) => a.createdAt - b.createdAt || (a._id < b._id ? -1 : 1),
    );
  },
});
