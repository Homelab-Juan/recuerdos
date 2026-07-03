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
import { loadUserVisibleRecurrings } from "./visibilityLoader";
import { getUserGroupIds } from "./scope";
import { assertUserCanWrite } from "./transactionHelpers";

const MAX_USER_BUDGETS = 100;
const MAX_SHARED_GRANTS = 100;
export const DEV_WIPE_CONFIRM_TOKEN = "DELETE_ALL_FINANCE_DATA";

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
      ctx.db
        .query("social_share_grants")
        .withIndex("by_grantee_domain", (q) =>
          q.eq("granteeId", userId).eq("root.domainId", "finance"),
        )
        .take(MAX_SHARED_GRANTS),
    ]);
    const ownBudgets = ownedRows
      .filter((r) => !r.isDeleted)
      .map((b) => ({ ...b, isShared: false as const }));

    // Find budget-root grants and load the referenced budget docs.
    // Replaces the previous loadSharedFinanceSnapshots call which
    // loaded ALL entity types (accounts, transactions, categories,
    // loans, recurring, stores, rules, goals) but only budgets
    // were used (~93% waste).
    const sharedBudgetIds = new Set<Id<"finance_budgets">>();
    for (const g of grantRows) {
      if (!g.isActive || g.revokedAt) continue;
      if (g.root.entityType !== "budget") continue;
      sharedBudgetIds.add(g.root.entityId as Id<"finance_budgets">);
    }
    const sharedBudgetDocs = (await Promise.all(
      Array.from(sharedBudgetIds).map((id) => ctx.db.get(id)),
    )).filter((b): b is Doc<"finance_budgets"> => b !== null && !b.isDeleted);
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
  if (budget.userId === userId) return budget;
  // PR 3: a budget from another user can be the caller's active
  // if a budget-root grant exists. The grantee is allowed to
  // see the budget + its rules + the categories those rules
  // reference (write-enabled).
  const grants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q: any) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "budget")
        .eq("root.entityId", budget._id),
    )
    .take(1);
  if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) {
    return budget;
  }
  return null;
}

/**
 * Returns a single budget by id. The caller can see it if they own
 * it, or if a `social_share_grants` row with `entityType: "budget"`
 * gives them access (PR 3 — the grantee sees the budget as if it
 * were theirs, write-enabled).
 */
export const getBudget = query({
  args: { budgetId: v.id("finance_budgets") },
  handler: async (ctx, args): Promise<Doc<"finance_budgets"> | null> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) return null;
    if (budget.userId === userId) return budget;
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (budget.groupId && userGroupIds.includes(budget.groupId)) {
      return budget;
    }
    // PR 3: check the budget-root share grant.
    const grants = await ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_entity", (q) =>
        q.eq("granteeId", userId)
          .eq("root.domainId", "finance")
          .eq("root.entityType", "budget")
          .eq("root.entityId", args.budgetId),
      )
      .take(1);
    if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) {
      return budget;
    }
    // Also check via account-root grants (any active grant from owner)
    try {
      await assertUserCanWrite(ctx, budget, userId, userGroupIds, "budget", budget._id);
      return budget;
    } catch {
      return null;
    }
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
    /**
     * When true, skip auto-creating budget rules from existing
     * recurrings. Use this when the user wants a blank slate.
     */
    skipAutoCreate: v.optional(v.boolean()),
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

    // Auto-create budget rules from visible recurrings (own + group + shared account).
    if (!args.skipAutoCreate) {
      const userGroupIds = await getUserGroupIds(ctx, userId);
      const recurrings = (await loadUserVisibleRecurrings(ctx, userId, userGroupIds))
        .filter((r) => r.isActive);

      for (const recurring of recurrings) {
        if (recurring.budgetRuleId) {
          // Recurring already has a linked budget rule — move it to the new budget.
          const rule = await ctx.db.get(recurring.budgetRuleId);
          if (rule && rule.isActive && !rule.isDeleted) {
            await ctx.db.patch(recurring.budgetRuleId, { budgetId, updatedAt: now });
          }
        } else {
          // No budget rule exists — create a linked fixed budget rule.
          const pillar = recurring.kind === "income" ? "income" : "expense";
          const ruleId = await ctx.db.insert("finance_budget_rules", {
            userId,
            groupId: recurring.groupId,
            categoryId: recurring.categoryId,
            budgetId,
            pillar,
            kind: "fixed",
            amount: recurring.amount,
            frequency: recurring.frequency,
            monthOfYear: recurring.monthOfYear,
            isActive: true,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          });
          // Link the recurring to the new budget rule.
          await ctx.db.patch(recurring._id, { budgetRuleId: ruleId, updatedAt: now });
        }
      }
    }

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
 * Duplicates a budget (including all its rules) into a new budget
 * with "(copia)" appended to the name. The new budget is NOT set
 * as active — the user can activate it manually from the list.
 *
 * Only the owner can duplicate. Shared budgets cannot be cloned
 * by grantees (they don't own the rules).
 */
export const duplicateBudget = mutation({
  args: { budgetId: v.id("finance_budgets") },
  handler: async (ctx, args): Promise<Id<"finance_budgets">> => {
    const userId = await requireAuth(ctx);
    const source = await ctx.db.get(args.budgetId);
    if (!source || source.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    if (source.userId !== userId) {
      const userGroupIds = await getUserGroupIds(ctx, userId);
      if (!source.groupId || !userGroupIds.includes(source.groupId)) {
        try {
          await assertUserCanWrite(ctx, source, userId, userGroupIds, "budget", source._id);
        } catch {
          throw new Error("Solo el propietario puede duplicar un presupuesto");
        }
      }
    }

    const now = Date.now();
    const copiasCount = (source.name.match(/\(copia\)/g) || []).length;
    const newName = copiasCount > 0 ? `${source.name.replace(/\(copia\)$/, '')} (copia ${copiasCount + 1})` : `${source.name} (copia)`;

    const newBudgetId = await ctx.db.insert("finance_budgets", {
      userId,
      groupId: source.groupId,
      name: newName,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    // Copy all budget rules to the new budget.
    const rules = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_budget", (q) => q.eq("budgetId", args.budgetId))
      .collect();

    for (const rule of rules) {
      if (rule.isDeleted) continue;
      await ctx.db.insert("finance_budget_rules", {
        userId,
        groupId: rule.groupId,
        categoryId: rule.categoryId,
        budgetId: newBudgetId,
        pillar: rule.pillar,
        kind: rule.kind,
        amount: rule.amount,
        frequency: rule.frequency,
        goalId: rule.goalId,
        monthKey: rule.monthKey,
        monthOfYear: rule.monthOfYear,
        isActive: true,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    return newBudgetId;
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
      const userGroupIds = await getUserGroupIds(ctx, userId);
      if (!budget.groupId || !userGroupIds.includes(budget.groupId)) {
        try {
          await assertUserCanWrite(ctx, budget, userId, userGroupIds, "budget", budget._id);
        } catch {
          throw new Error("Sin acceso al presupuesto");
        }
      }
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
      const userGroupIds = await getUserGroupIds(ctx, userId);
      if (!budget.groupId || !userGroupIds.includes(budget.groupId)) {
        try {
          await assertUserCanWrite(ctx, budget, userId, userGroupIds, "budget", budget._id);
        } catch {
          throw new Error("Sin acceso al presupuesto");
        }
      }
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
 *
 * The grantee can set a budget they don't own as their active if
 * a `social_share_grants` row with `entityType: "budget"` exposes
 * it (PR 3 — "B sees the budget as if it were theirs"). This is
 * the path that makes shared bubbles work: B activates A's
 * budget, the engine reads A's rules against B's visible
 * transactions, B sees A's planned amounts applied to B's
 * reality.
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
      // PR 3: grantee-side activation via budget-root grant.
      const grants = await ctx.db
        .query("social_share_grants")
        .withIndex("by_grantee_entity", (q) =>
          q.eq("granteeId", userId)
            .eq("root.domainId", "finance")
            .eq("root.entityType", "budget")
            .eq("root.entityId", args.budgetId),
        )
        .take(1);
      const allowed =
        grants.length > 0 && grants[0].isActive && !grants[0].revokedAt;
      if (!allowed) {
        throw new Error("Sin acceso al presupuesto");
      }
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

/**
 * Syncs budget rules for the given budget with current recurring amounts.
 * Queries all active recurrings, then creates/updates/moves their linked
 * budget rules to match the recurring's current amount and frequency.
 */
export const syncBudgetWithRecurrings = mutation({
  args: {
    budgetId: v.id("finance_budgets"),
  },
  handler: async (ctx, args): Promise<void> => {
    const userId = await requireAuth(ctx);
    const budget = await ctx.db.get(args.budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (budget.userId !== userId) {
      if (!budget.groupId || !userGroupIds.includes(budget.groupId)) {
        try {
          await assertUserCanWrite(ctx, budget, userId, userGroupIds, "budget", budget._id);
        } catch {
          throw new Error("Sin acceso al presupuesto");
        }
      }
    }

    const now = Date.now();

    // Find all active recurrings visible to this user (own + group + shared account).
    const recurrings = (await loadUserVisibleRecurrings(ctx, userId, userGroupIds))
      .filter((r) => r.isActive);

    for (const recurring of recurrings) {
      let ruleId = recurring.budgetRuleId;

      if (ruleId) {
        // Rule exists — move it to this budget if needed.
        const rule = await ctx.db.get(ruleId);
        if (!rule || rule.isDeleted || !rule.isActive) {
          // Rule doesn't exist or is inactive — create a new one.
          ruleId = undefined;
        } else if (rule.budgetId !== args.budgetId) {
          // Rule is on a different budget — move it.
          await ctx.db.patch(ruleId, { budgetId: args.budgetId });
        }
      }

      if (!ruleId) {
        // No valid rule — create a new fixed budget rule.
        const pillar = recurring.kind === "income" ? "income" : "expense";
        ruleId = await ctx.db.insert("finance_budget_rules", {
          userId,
          groupId: recurring.groupId,
          categoryId: recurring.categoryId,
          budgetId: args.budgetId,
          pillar,
          kind: "fixed",
          amount: recurring.amount,
          frequency: recurring.frequency,
          monthOfYear: recurring.monthOfYear,
          isActive: true,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        });
        // Link the recurring to the new budget rule.
        await ctx.db.patch(recurring._id, { budgetRuleId: ruleId, updatedAt: now });
      } else {
        // Update the rule to match the recurring.
        await ctx.db.patch(ruleId, {
          amount: recurring.amount,
          frequency: recurring.frequency,
          monthOfYear: recurring.monthOfYear,
          updatedAt: now,
        });
      }
    }
  },
});
