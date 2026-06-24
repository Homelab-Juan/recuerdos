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
//
// `devWipeAllFinanceData` is the dev-only escape hatch. It deletes
// every row in every `finance_*` table (and resets
// `users.activeBudgetId` to null) so the dev DB starts from a clean
// slate. It refuses to run without the caller's `confirmToken`
// matching `DEV_WIPE_CONFIRM_TOKEN` — a string the operator must
// type into the call. This is self-documenting (the function name
// already says "devWipe") and avoids any env-var coupling.

import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAuth } from "../authHelpers";

const MAX_USER_BUDGETS = 100;
export const DEV_WIPE_CONFIRM_TOKEN = "DELETE_ALL_FINANCE_DATA";

/**
 * Returns the user's non-deleted budgets. Sorted by `createdAt` asc
 * so the oldest is first in the list (the "Mi presupuesto" default
 * sits at the top).
 *
 * In PR 3 this will be extended to also return grants-shared budgets
 * via `loadUserVisibleBudgetIds` (mirror of `loadUserVisibleAccountIds`).
 * For PR 1 we only return the user's own.
 */
export const listBudgets = query({
  args: {},
  handler: async (ctx): Promise<Doc<"finance_budgets">[]> => {
    const userId = await requireAuth(ctx);
    const rows = await ctx.db
      .query("finance_budgets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_USER_BUDGETS);
    return rows
      .filter((r) => !r.isDeleted)
      .sort((a, b) => a.createdAt - b.createdAt || (a._id < b._id ? -1 : 1));
  },
});

/**
 * Returns the user's active budget (the one referenced by
 * `users.activeBudgetId`). Null if the user has no active budget or
 * the referenced budget is gone (archived by another path) or
 * soft-deleted.
 */
export const getActiveBudget = query({
  args: {},
  handler: async (ctx): Promise<Doc<"finance_budgets"> | null> => {
    const userId = await requireAuth(ctx);
    return await loadActiveBudgetDoc(ctx, userId);
  },
});

/**
 * Returns the user's active budget id (the referenced
 * `finance_budgets` row's `_id`). Used by the engine queries
 * (`getBudgetTree`, `getPillarBubbleView`, `getBudgetTreeForYear`)
 * to filter rules by `budgetId` without doing a full doc fetch. The
 * engine calls this when the caller didn't pass an explicit
 * `budgetId` arg.
 *
 * Returns null when the user has no active, the active was
 * soft-deleted, or the active belongs to another user (paranoid
 * check; the field is on the user's row so this is normally
 * impossible). When null, the engine returns an empty tree +
 * `isEmpty: true`.
 */
export const getActiveBudgetId = query({
  args: {},
  handler: async (
    ctx,
  ): Promise<Id<"finance_budgets"> | null> => {
    const userId = await requireAuth(ctx);
    const budget = await loadActiveBudgetDoc(ctx, userId);
    return budget ? budget._id : null;
  },
});

async function loadActiveBudgetDoc(
  ctx: { db: any },
  userId: Id<"users">,
): Promise<Doc<"finance_budgets"> | null> {
  const user = await ctx.db.get(userId);
  if (!user || !user.activeBudgetId) return null;
  const budget = await ctx.db.get(user.activeBudgetId);
  if (!budget || budget.isDeleted) return null;
  // Defensive: a budget from another user is never the caller's
  // active. (The field is on the user's row so this is paranoid,
  // but cheap and removes a footgun if the field is ever
  // reassigned by an admin path.)
  if (budget.userId !== userId) return null;
  return budget;
}

/**
 * Returns a single budget by id. The caller can see it if they own
 * it (any non-deleted row) or (PR 3) if a grant exists for it.
 */
export const getBudget = query({
  args: { budgetId: v.id("finance_budgets") },
  handler: async (ctx, args): Promise<Doc<"finance_budgets"> | null> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) return null;
    if (budget.userId === userId) return budget;
    // PR 3 will check share grants here. For PR 1, only the owner
    // can read.
    return null;
  },
});

/**
 * Creates a new budget. The caller becomes the owner. If the user
 * has no active budget (`users.activeBudgetId` is null), the new
 * budget is automatically set as active — otherwise the user would
 * see the empty state on first read, which is a worse UX than
 * making the first budget the implicit active.
 *
 * Idempotency: budgets are keyed by id (auto-assigned). Two budgets
 * with the same name from the same user are allowed (the user may
 * want "Mi presupuesto" and "Vacaciones 2026" with the same prefix);
 * the UI can disambiguate by listing all of them.
 */
export const createBudget = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args): Promise<Id<"finance_budgets">> => {
    const userId = await requireAuth(ctx);
    const trimmed = args.name.trim();
    if (trimmed.length === 0) {
      throw new Error("El nombre del presupuesto no puede estar vacío");
    }
    if (trimmed.length > 80) {
      throw new Error("El nombre del presupuesto es demasiado largo (máx. 80 caracteres)");
    }
    const now = Date.now();
    const budgetId = await ctx.db.insert("finance_budgets", {
      userId,
      groupId: args.groupId,
      name: trimmed,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    // First-budget-becomes-active: skip the empty state for users
    // who just signed up.
    const user = await ctx.db.get(userId);
    if (user && !user.activeBudgetId) {
      await ctx.db.patch(userId, { activeBudgetId: budgetId });
    }
    return budgetId;
  },
});

/**
 * Renames a budget. Only the owner can rename.
 */
export const updateBudget = mutation({
  args: {
    budgetId: v.id("finance_budgets"),
    name: v.string(),
  },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    if (budget.userId !== userId) {
      throw new Error("Sin acceso al presupuesto");
    }
    const trimmed = args.name.trim();
    if (trimmed.length === 0) {
      throw new Error("El nombre del presupuesto no puede estar vacío");
    }
    if (trimmed.length > 80) {
      throw new Error("El nombre del presupuesto es demasiado largo (máx. 80 caracteres)");
    }
    await ctx.db.patch(args.budgetId, {
      name: trimmed,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Soft-deletes a budget and detaches its rules (their `budgetId`
 * becomes null; the rules are "unbudgeted" and invisible to the
 * engine). If the archived budget was the user's active, the
 * active is cleared so the engine returns an empty tree + the UI
 * shows the "no active budget" empty state.
 *
 * Only the owner can archive. PR 3 will also let the grantee
 * archive a budget they were shared (if the share is write-enabled,
 * which the budget share always is).
 */
export const archiveBudget = mutation({
  args: { budgetId: v.id("finance_budgets") },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    if (budget.userId !== userId) {
      throw new Error("Sin acceso al presupuesto");
    }
    const now = Date.now();
    // Detach rules: this is the rule's `budgetId = null` walk. The
    // engine filter (PR 2) treats null-budgetId rules as invisible.
    const rules = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_budget", (q) => q.eq("budgetId", args.budgetId))
      .take(300);
    for (const rule of rules) {
      if (rule.isDeleted) continue;
      await ctx.db.patch(rule._id, { budgetId: undefined, updatedAt: now });
    }
    // Clear active if it points at the archived budget.
    const user = await ctx.db.get(userId);
    if (user && user.activeBudgetId === args.budgetId) {
      await ctx.db.patch(userId, { activeBudgetId: undefined });
    }
    await ctx.db.patch(args.budgetId, {
      isDeleted: true,
      updatedAt: now,
    });
  },
});

/**
 * Sets the user's active budget. Idempotent (calling it with the
 * already-active budget is a no-op).
 */
export const setActiveBudget = mutation({
  args: { budgetId: v.id("finance_budgets") },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    if (budget.userId !== userId) {
      throw new Error("Sin acceso al presupuesto");
    }
    const user = await ctx.db.get(userId);
    if (user && user.activeBudgetId === args.budgetId) return;
    await ctx.db.patch(userId, { activeBudgetId: args.budgetId });
  },
});

/**
 * Dev-only: deletes every row in every `finance_*` table and
 * resets `users.activeBudgetId` to null. Used once on the dev DB
 * to start the budget feature from a clean slate. The user
 * explicitly said "in dev we can just delete it" — no migration
 * is needed because finance isn't in use yet.
 *
 * Refuses to run without the right `confirmToken`. The token is
 * a string constant; the operator must type it explicitly into the
 * call. Use the dashboard or the CLI:
 *
 *   npx convex run finance/budgets:devWipeAllFinanceData \
 *     '{"confirmToken":"DELETE_ALL_FINANCE_DATA"}' \
 *     --identity '{"subject":"<admin-user-id>","issuer":"https://api.dev.convex.dev","name":"admin"}'
 */
export const devWipeAllFinanceData = mutation({
  args: { confirmToken: v.string() },
  handler: async (ctx, args): Promise<{ deleted: Record<string, number> }> => {
    if (args.confirmToken !== DEV_WIPE_CONFIRM_TOKEN) {
      throw new Error(
        `devWipeAllFinanceData requires confirmToken="${DEV_WIPE_CONFIRM_TOKEN}" — this is a destructive operation`,
      );
    }
    const userId = await requireAuth(ctx);
    void userId;

    const tables: Array<
      | "finance_account_orders"
      | "finance_accounts"
      | "finance_budget_rules"
      | "finance_budgets"
      | "finance_categories"
      | "finance_goals"
      | "finance_group_members"
      | "finance_groups"
      | "finance_loan_amortization_events"
      | "finance_loan_rate_periods"
      | "finance_loans"
      | "finance_notifications"
      | "finance_recurring"
      | "finance_savings"
      | "finance_split_items"
      | "finance_stores"
      | "finance_transactions"
    > = [
      "finance_account_orders",
      "finance_accounts",
      "finance_budget_rules",
      "finance_budgets",
      "finance_categories",
      "finance_goals",
      "finance_group_members",
      "finance_groups",
      "finance_loan_amortization_events",
      "finance_loan_rate_periods",
      "finance_loans",
      "finance_notifications",
      "finance_recurring",
      "finance_savings",
      "finance_split_items",
      "finance_stores",
      "finance_transactions",
    ];

    const deleted: Record<string, number> = {};
    for (const table of tables) {
      const rows = await ctx.db.query(table).take(1000);
      for (const row of rows) {
        await ctx.db.delete(row._id);
      }
      deleted[table] = rows.length;
    }

    // Reset activeBudgetId on every user. We scan the users table
    // by paginating the implicit order — there are very few users
    // in dev.
    let userPages = 0;
    const userRows = await ctx.db.query("users").take(1000);
    for (const u of userRows) {
      if (u.activeBudgetId) {
        await ctx.db.patch(u._id, { activeBudgetId: undefined });
      }
    }
    userPages = userRows.length;
    deleted["users.activeBudgetId reset"] = userPages;

    return { deleted };
  },
});
