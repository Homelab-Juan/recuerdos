// ── Budget rules CRUD ──────────────────────────────────────────────────────
//
// The execution layer linking a Category to a Pillar with a specific
// kind (fixed monthly rule, dynamic goal, or a one-month punctual
// budget). This is the API the UI uses to create the new entries
// the engine reads from.
//
// Validation rules per kind:
//   - kind: "fixed"      → requires amount > 0 and a frequency.
//   - kind: "goal"       → requires goalId; amount + frequency must be empty.
//   - kind: "one_month"  → requires amount > 0; frequency + goalId must
//                          be empty; the rule is anchored to a single
//                          monthKey (defaults to the create-time month).
//
// Idempotency: per (userId, categoryId, pillar, kind) at most one
// active rule. Re-creating the same shape returns the existing id.

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { toDayKey } from "../shared/dateUtils";
import {
    enumerateMonths,
    enumerateYearlyMonths,
    validateMonthKeyShape
} from "./monthKeys";
import {
    getUserGroupIds,
    normalizeScopeArgs,
    requireGroupMembership,
    type ScopeArgs,
} from "./scope";
import {
    collectSharedDocs,
    loadSharedFinanceSnapshots,
} from "./sharedVisibility";
import { assertUserCanWrite } from "./transactionHelpers";
import {
    financePillarValidator,
    recurringFrequencyValidator,
} from "./validators";
import { loadUserVisibleCategoryIds } from "./visibilityLoader";

const MAX_SCOPED_QUERY_ROWS = 300;

const PILLAR_KIND_COMBOS: Record<string, ReadonlyArray<"fixed" | "goal" | "one_month">> = {
  income: ["fixed", "one_month"],
  expense: ["fixed", "one_month"],
  savings: ["fixed", "goal"],
  investment: ["fixed", "goal"],
};

const RECURRING_FREQUENCY_SET = new Set([
  "daily",
  "weekly",
  "semiMonthly",
  "monthly",
  "intervalMonths",
  "yearly",
  "intervalYears",
]);

function currentMonthKey(): string {
  // dayKey is "YYYY-MM-DD" UTC; the monthKey is the first 7 chars.
  return toDayKey(new Date()).slice(0, 7);
}

// ── Helpers ────────────────────────────────────────────────────────────────

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new ConvexError({ code: "not_found" });
}

async function requireOwnedCategory(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) {
    throw new Error("Categoría no encontrada");
  }
  assertUserHasAccess(category, userId, userGroupIds);
  return category;
}

async function requireOwnedGoal(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  goalId: Id<"finance_goals">,
): Promise<Doc<"finance_goals">> {
  const goal = await ctx.db.get(goalId);
  if (!goal || goal.isDeleted) {
    throw new Error("Meta no encontrada");
  }
  assertUserHasAccess(goal, userId, userGroupIds);
  return goal;
}

function validateKindShape(
  kind: "fixed" | "goal" | "one_month",
  amount: number | undefined,
  frequency: string | undefined,
  goalId: Id<"finance_goals"> | undefined,
): void {
  if (kind === "fixed") {
    if (amount === undefined || !(amount > 0)) {
      throw new Error("Importe inválido");
    }
    if (!frequency || !RECURRING_FREQUENCY_SET.has(frequency)) {
      throw new Error("Frecuencia inválida");
    }
    if (goalId) {
      throw new Error("Una regla fija no puede tener goalId");
    }
  } else if (kind === "goal") {
    if (!goalId) {
      throw new Error("Las reglas-meta requieren goalId");
    }
    if (amount !== undefined) {
      throw new Error("Una regla-meta no admite amount");
    }
    if (frequency !== undefined) {
      throw new Error("Una regla-meta no admite frequency");
    }
  } else {
    // one_month
    if (amount === undefined || !(amount > 0)) {
      throw new Error("Importe inválido");
    }
    if (frequency !== undefined) {
      throw new Error("Una regla puntual no admite frequency");
    }
    if (goalId) {
      throw new Error("Una regla puntual no admite goalId");
    }
  }
}

// ── Create ─────────────────────────────────────────────────────────────────

export const createBudgetRule = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    pillar: financePillarValidator,
    kind: v.union(
      v.literal("fixed"),
      v.literal("goal"),
      v.literal("one_month"),
    ),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    goalId: v.optional(v.id("finance_goals")),
    monthKey: v.optional(v.string()),
    // Target month (1-12) for yearly / intervalYears rules. The
    // engine applies the rule's full amount in that month of every
    // year, and zero in other months. Required when frequency is
    // 'yearly'; ignored otherwise.
    monthOfYear: v.optional(v.number()),
    groupId: v.optional(v.id("finance_groups")),
    /**
     * The budget this rule belongs to. When omitted, the user's
     * `users.activeBudgetId` is used. The mutation refuses to
     * create a rule if neither is set — every rule must be owned
     * by a budget, otherwise it's invisible to the engine. The
     * UI guides the user to activate a budget before allowing
     * rule creation; this guard is the server-side backstop.
     */
    budgetId: v.optional(v.id("finance_budgets")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!PILLAR_KIND_COMBOS[args.pillar]?.includes(args.kind)) {
      throw new Error(`Combinación pilar/tipo inválida: ${args.pillar}/${args.kind}`);
    }
    validateKindShape(args.kind, args.amount, args.frequency, args.goalId);
    // When the form sends an explicit `monthOfYear` for a
    // yearly rule, validate it. Leaving it undefined is
    // allowed: the engine falls back to the rule's
    // `createdAt`, which is the legacy behaviour and is
    // exercised by existing tests and by rules imported from
    // other code paths. The form's own local validation
    // (useBudgetRuleForm) is the user-facing contract — a
    // yearly rule from the form is never created without a
    // `monthOfYear`.
    if (
      args.monthOfYear !== undefined &&
      (args.monthOfYear < 1 || args.monthOfYear > 12)
    ) {
      throw new Error("Mes inválido (1-12) para una regla anual");
    }

    // Accept bilateral grants on the category.
    const category = await ctx.db.get(args.categoryId);
    if (!category || category.isDeleted) {
      throw new Error("Categoría no encontrada");
    }
    await assertUserCanWrite(ctx, category, userId, userGroupIds, "category", args.categoryId);
    if (args.kind === "goal" && args.goalId) {
      const goal = await ctx.db.get(args.goalId);
      if (!goal || goal.isDeleted) {
        throw new Error("Meta no encontrada");
      }
      await assertUserCanWrite(ctx, goal, userId, userGroupIds, "category", args.categoryId);
      if (goal.pillar !== args.pillar) {
        throw new Error("La meta no coincide con el pilar");
      }
    }

    // Resolve the rule's budget. If the caller didn't pass one,
    // use the user's active. If neither is set, refuse — the
    // engine would create an unbudgeted rule that no view
    // surfaces. The UI shows an empty state and a "Create
    // budget" CTA before the user can reach the rule form.
    let budgetId = args.budgetId ?? null;
    if (!budgetId) {
      const user = await ctx.db.get(userId);
      budgetId = user?.activeBudgetId ?? null;
    }
    if (!budgetId) {
      throw new Error(
        "No tienes un presupuesto activo. Activa uno antes de crear reglas.",
      );
    }
    const budget = await ctx.db.get(budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }
    if (budget.userId !== userId) {
      await assertUserCanWrite(ctx, budget, userId, userGroupIds, "budget", budgetId);
    }

    // one_month rules are anchored to a specific month. Default to
    // the current month when the caller doesn't supply one.
    const monthKey = args.kind === "one_month"
      ? (args.monthKey ?? currentMonthKey())
      : undefined;

    // Idempotency: if there's already an active rule for this
    // (user, category, pillar, kind) IN THE SAME BUDGET, return
    // it. For yearly rules, treat a row with the same
    // `monthOfYear` as the same rule — a yearly rule anchored
    // to August is a different budget from one anchored to
    // March, so an existing August rule must NOT block a new
    // March rule. The idempotency is scoped to the budget so
    // that the same category/pillar/kind can exist in two
    // different budgets without colliding.
    const existing = await findActiveRule(
      ctx,
      userId,
      args.categoryId,
      args.pillar,
      args.kind,
      args.kind === "fixed" && args.frequency === "yearly"
        ? args.monthOfYear
        : undefined,
    );
    if (existing && existing.budgetId === budgetId) return { id: existing._id };

    const now = Date.now();
    const id = await ctx.db.insert("finance_budget_rules", {
      userId,
      groupId: args.groupId,
      categoryId: args.categoryId,
      budgetId,
      pillar: args.pillar,
      kind: args.kind,
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
      ...(args.frequency !== undefined ? { frequency: args.frequency } : {}),
      ...(args.goalId !== undefined ? { goalId: args.goalId } : {}),
      ...(monthKey !== undefined ? { monthKey } : {}),
      ...(args.monthOfYear !== undefined ? { monthOfYear: args.monthOfYear } : {}),
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    return { id };
  },
});

// ── Update ─────────────────────────────────────────────────────────────────

export const updateBudgetRule = mutation({
  args: {
    ruleId: v.id("finance_budget_rules"),
    amount: v.optional(v.number()),
    frequency: v.optional(recurringFrequencyValidator),
    /**
     * Target month (1-12) for yearly / intervalYears rules.
     * When supplied for a yearly rule it replaces the rule's
     * `monthOfYear`; for non-yearly rules it is ignored.
     */
    monthOfYear: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    /**
     * Override the freeze boundary for testing. When provided,
     * months before this key are frozen as one_month rules with
     * the old amount. Omit for production (uses the current month).
     */
    freezeUpToKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) {
      throw new Error("Regla no encontrada");
    }
    const category = await ctx.db.get(rule.categoryId);
    if (!category || category.isDeleted) {
      throw new Error("Categoría no encontrada");
    }
    // PR — dedicated budgets: the user can write the rule if
    // either (a) they own it / share a group, (b) the account-
    // or category-root share cascade grants access, or (c) the
    // budget-root cascade grants access (the rule is in a
    // budget the grantee has been granted write access to).
    // The user wanted "B sees the budget as if it were theirs" —
    // they can edit its rules.
    let canWrite = false;
    try {
      await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);
      canWrite = true;
    } catch {
      canWrite = false;
    }
    if (!canWrite && rule.budgetId) {
      await assertUserCanWrite(ctx, rule, userId, userGroupIds, "budget", rule.budgetId);
      canWrite = true;
    }
    if (!canWrite) {
      throw new Error("Sin acceso a la regla");
    }

    const nextAmount = args.amount ?? rule.amount;
    const nextFrequency = args.frequency ?? rule.frequency;
    validateKindShape(rule.kind, nextAmount, nextFrequency, rule.goalId);
    // Same lenient validation as the create path: an explicit
    // `monthOfYear` is validated; leaving it undefined is
    // allowed and the engine falls back to `createdAt`.
    if (
      args.monthOfYear !== undefined &&
      (args.monthOfYear < 1 || args.monthOfYear > 12)
    ) {
      throw new Error("Mes inválido (1-12) para una regla anual");
    }

    // ── Freeze past months when a fixed rule's amount changes ──
    // When the user edits a fixed rule's amount, past months
    // are frozen as one_month rules with the old amount. The
    // current + future months use the new amount from the
    // updated fixed rule.
    if (
      args.amount !== undefined &&
      rule.amount !== undefined &&
      args.amount !== rule.amount &&
      rule.kind === "fixed"
    ) {
      if (args.freezeUpToKey !== undefined) {
        validateMonthKeyShape(args.freezeUpToKey);
      }
      const now = Date.now();
      const boundaryKey =
        args.freezeUpToKey ??
        (() => {
          const today = new Date();
          const y = today.getFullYear();
          const m = String(today.getMonth() + 1).padStart(2, "0");
          return `${y}-${m}`;
        })();
      const startDate = new Date(rule.createdAt);
      const startKey = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, "0")}`;

      if (startKey < boundaryKey) {
        let pastKeys = enumerateMonths(startKey, boundaryKey);
        if (pastKeys.length > MAX_PAST_MONTHS_TO_PRESERVE) {
          pastKeys = pastKeys.slice(-MAX_PAST_MONTHS_TO_PRESERVE);
        }

        // Skip months that already have a one_month override.
        const existing = await ctx.db
          .query("finance_budget_rules")
          .withIndex("by_user_pillar_active", (q: any) =>
            q.eq("userId", userId).eq("pillar", rule.pillar).eq("isActive", true),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
        const existingByMonth = new Set(
          existing
            .filter(
              (r: any) =>
                r.kind === "one_month" &&
                r.categoryId === rule.categoryId &&
                r.monthKey,
            )
            .map((r: any) => r.monthKey),
        );

        for (const pastKey of pastKeys) {
          if (existingByMonth.has(pastKey)) continue;
          await ctx.db.insert("finance_budget_rules", {
            userId,
            groupId: rule.groupId,
            categoryId: rule.categoryId,
            pillar: rule.pillar,
            kind: "one_month",
            amount: rule.amount,
            monthKey: pastKey,
            budgetId: rule.budgetId,
            isActive: true,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }

    await ctx.db.patch(args.ruleId, {
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
      ...(args.frequency !== undefined ? { frequency: args.frequency } : {}),
      ...(args.monthOfYear !== undefined ? { monthOfYear: args.monthOfYear } : {}),
      ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

// ── Archive ────────────────────────────────────────────────────────────────

export const archiveBudgetRule = mutation({
  args: { ruleId: v.id("finance_budget_rules") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) {
      throw new Error("Regla no encontrada");
    }
    await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);
    // PR — dedicated budgets: a budget-root grant also grants
    // write access. Same try/catch pattern as the update path.
    let canWriteArchive = true;
    try {
      await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);
    } catch {
      if (!rule.budgetId) {
        throw new Error("Sin acceso a la regla");
      }
      await assertUserCanWrite(ctx, rule, userId, userGroupIds, "budget", rule.budgetId);
      canWriteArchive = true;
    }
    void canWriteArchive;
    await ctx.db.patch(args.ruleId, {
      isDeleted: true,
      isActive: false,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

// ── Set the budget for a specific month (one_month override) ───────────────
//
// The Year Budget Grid View calls this when the user edits a
// single cell. The intent: write a `kind: "one_month"` rule
// anchored to the target month. If a one_month rule already
// exists for (user, category, pillar, monthKey), update its
// amount. Otherwise create one. The cell semantics stay
// consistent with the rest of the engine — the recurring
// rule (if any) is preserved; this mutation just adds a
// per-month override.
//
// Idempotency: re-calling with the same args returns the
// same `ruleId`. Mirrors the existing
// `createBudgetRule` idempotency for the (user, category,
// pillar, kind, monthKey) shape.

export const setBudgetForMonth = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    monthKey: v.string(),
    pillar: financePillarValidator,
    amount: v.number(),
  },
  handler: async (ctx, args): Promise<{ ruleId: Id<"finance_budget_rules">; created: boolean }> => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    validateMonthKeyShape(args.monthKey);
    if (!(args.amount >= 0)) {
      throw new Error("Importe invalido");
    }
    if (!Number.isFinite(args.amount)) {
      throw new Error("Importe invalido");
    }
    // Pillar / kind combo: one_month is allowed only for
    // income and expense (savings and investment are
    // goal-only per the PILLAR_KIND_COMBOS map).
    if (args.pillar !== "income" && args.pillar !== "expense") {
      throw new Error("one_month solo aplica a income/expense");
    }

    // Resolve the active budget so the one_month rule is scoped
    // to it. Without budgetId, the rule would leak across budgets
    // (loadActiveRules includes budgetId === undefined).
    let budgetId: Id<"finance_budgets"> | null = null;
    const user = await ctx.db.get(userId);
    budgetId = user?.activeBudgetId ?? null;
    if (!budgetId) {
      throw new Error(
        "No tienes un presupuesto activo. Activa uno antes de editar.",
      );
    }
    const budget = await ctx.db.get(budgetId);
    if (!budget || budget.isDeleted) {
      throw new Error("Presupuesto no encontrado");
    }

    // Ownership check on the category. Reuse the share-aware
    // helper that the other write paths (`createBudgetRule`,
    // `updateBudgetRule`, `archiveBudgetRule`, `archiveBudgetRuleFromMonth`)
    // use: the writer is allowed if they own the category, are in
    // a group that owns it, or hold an active bilateral grant on
    // the category itself. Without the grant check, a grantee
    // viewing a shared category through the year grid would
    // open the inline cell editor, type a new amount, and hit
    // save — only for the mutation to throw "Sin permisos sobre
    // la categoria" and have the cell silently revert (the
    // optimistic catch handler only logs to console).
    const category = await ctx.db.get(args.categoryId);
    if (!category || category.isDeleted) {
      throw new Error("Categoria no encontrada");
    }
    await assertUserCanWrite(
      ctx,
      category,
      userId,
      userGroupIds,
      "category",
      args.categoryId,
    );

    // Find an existing active one_month rule for this
    // (user, category, pillar, monthKey) within the active budget.
    const all = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_user_pillar_active", (q) =>
        q.eq("userId", userId).eq("pillar", args.pillar).eq("isActive", true),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    const existing = all.find(
      (r) =>
        r.kind === "one_month" &&
        r.monthKey === args.monthKey &&
        r.categoryId === args.categoryId &&
        (r.budgetId === undefined || r.budgetId === budgetId),
    );

    const now = Date.now();

    if (existing) {
      await ctx.db.patch(existing._id, {
        amount: args.amount,
        updatedAt: now,
        ...(existing.budgetId === undefined ? { budgetId } : {}),
      });
      return { ruleId: existing._id, created: false };
    }

    const newId = await ctx.db.insert("finance_budget_rules", {
      userId,
      categoryId: args.categoryId,
      pillar: args.pillar,
      kind: "one_month",
      amount: args.amount,
      monthKey: args.monthKey,
      budgetId,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    return { ruleId: newId, created: true };
  },
});

// ── Archive from a month (detonate into one_month rules) ───────────────────
//
// The plain `archiveBudgetRule` wipes the rule for every month, which
// destroys the past — June and July's historical budget display goes
// to zero the moment the user deletes "the August budget". This
// mutation detaches the rule at a specific month: past months are
// frozen as individual one_month rules (preserving the historical
// amount), the from-month becomes a one_month rule with the
// requested amount (default 0 = the deletion), and the original is
// archived. Future months are intentionally NOT auto-created — the
// user creates a new rule if they want one.
//
//   before (monthly 100 EUR, created March 2026):
//     Mar May Jul Aug Sep
//     100 100 100 100 100
//
//   after archiveBudgetRuleFromMonth({ ruleId, fromMonthKey: "2026-08" }):
//     Mar May Jul Aug Sep
//     100 100 100   0   0   (Mar-May-Jul are one_month rules; the
//                              original fixed rule is archived; Sep has
//                              no rule until the user creates one)
//
// Behaviour by kind:
//   - kind: "one_month"  → just archive (the rule is already
//                          month-specific; detonation is a no-op).
//   - kind: "goal"       → reject (goals are timeline-driven;
//                          "delete for this month" doesn't fit).
//   - kind: "fixed"      → detonate as described above.

const MAX_PAST_MONTHS_TO_PRESERVE = 60; // 5 years of history, hard cap



export const archiveBudgetRuleFromMonth = mutation({
  args: {
    ruleId: v.id("finance_budget_rules"),
    fromMonthKey: v.string(),
    /**
     * The amount for the `fromMonthKey` one_month rule. Default 0
     * (the deletion). The user can pass a non-zero amount if they
     * want to keep a placeholder value for the deleted month.
     */
    fromAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    validateMonthKeyShape(args.fromMonthKey);

    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) {
      throw new Error("Regla no encontrada");
    }
    await assertUserCanWrite(ctx, rule, userId, userGroupIds, "category", rule.categoryId);

    // one_month: already month-specific, just archive.
    if (rule.kind === "one_month") {
      await ctx.db.patch(args.ruleId, {
        isDeleted: true,
        isActive: false,
        updatedAt: Date.now(),
      });
      return { ok: true, detached: false };
    }

    // goal: reject. Goal rules are timeline-driven; the
    // "delete for this month" mental model doesn't apply.
    if (rule.kind === "goal") {
      throw new Error(
        "No se puede eliminar un mes específico de una regla-meta",
      );
    }

    // fixed: detonate. The rule must have an amount to preserve.
    if (rule.amount == null) {
      throw new Error("La regla no tiene importe");
    }
    if (rule.pillar !== "income" && rule.pillar !== "expense") {
      // Defensive: the engine only emits fixed rows for income/expense
      // (savings/investment are goal-only). The validator on create
      // already enforces this; this guard makes the detonation's
      // contract explicit.
      throw new Error("La detonación solo aplica a reglas de income/expense");
    }

    const fromAmount = args.fromAmount ?? 0;
    if (fromAmount < 0) {
      throw new Error("fromAmount debe ser >= 0");
    }

    // Compute the rule's effective "start" month. The rule was
    // created at some timestamp; the start is that timestamp's
    // monthKey. Past one_month rules are inserted for every
    // month in [start, fromMonthKey) — capped at
    // MAX_PAST_MONTHS_TO_PRESERVE so very old rules don't
    // explode into hundreds of rows.
    const startDate = new Date(rule.createdAt);
    const startMonthKey = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, "0")}`;

    if (startMonthKey > args.fromMonthKey) {
      // The from-month is BEFORE the rule's creation month — the
      // rule was never active here. The user probably meant a
      // different month. Reject to avoid a confusing UI state.
      throw new Error(
        `El mes ${args.fromMonthKey} es anterior a la creación de la regla (${startMonthKey})`,
      );
    }

    // Enumerate the past months to preserve. For monthly
    // rules, every month in the range contributes. For
    // yearly / intervalYears, only the months matching
    // `monthOfYear` contribute — the rule's amount only
    // applies in those months. This is what makes a yearly
    // Aug-only rule detonate to a 2-row past (Aug 2024 + Aug
    // 2025) instead of 23 rows.
    const isYearly =
      rule.frequency === "yearly" || rule.frequency === "intervalYears";
    const monthOfYear = rule.monthOfYear;
    let pastMonthKeys: string[];
    if (isYearly) {
      if (monthOfYear === undefined) {
        // Legacy yearly rule without `monthOfYear`: fall
        // back to the createdAt month (matches the engine's
        // engine-level fallback for the same case).
        const fallbackMonth = new Date(rule.createdAt).getUTCMonth() + 1;
        pastMonthKeys = enumerateYearlyMonths(
          startMonthKey,
          args.fromMonthKey,
          fallbackMonth,
        );
      } else {
        pastMonthKeys = enumerateYearlyMonths(
          startMonthKey,
          args.fromMonthKey,
          monthOfYear,
        );
      }
    } else {
      pastMonthKeys = enumerateMonths(startMonthKey, args.fromMonthKey);
    }
    if (pastMonthKeys.length > MAX_PAST_MONTHS_TO_PRESERVE) {
      // Keep only the most recent MAX_PAST_MONTHS_TO_PRESERVE
      // months. Older history is dropped — extremely old rules
      // would otherwise create hundreds of one_month rows.
      pastMonthKeys = pastMonthKeys.slice(-MAX_PAST_MONTHS_TO_PRESERVE);
    }

    // Reject if any of the past months (or the from-month) already
    // has a one_month rule for this (user, category, pillar). The
    // user can archive those first.
    const existingOneMonth = await ctx.db
      .query("finance_budget_rules")
      .withIndex("by_user_pillar_active", (q: any) =>
        q.eq("userId", userId).eq("pillar", rule.pillar).eq("isActive", true),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    const conflicting = existingOneMonth.find(
      (r: Doc<"finance_budget_rules">) =>
        r._id !== rule._id &&
        r.categoryId === rule.categoryId &&
        r.kind === "one_month" &&
        r.monthKey !== undefined &&
        (pastMonthKeys.includes(r.monthKey) || r.monthKey === args.fromMonthKey),
    );
    if (conflicting) {
      throw new Error(
        `Ya existe una regla puntual para ${conflicting.monthKey}; archívala primero`,
      );
    }

    const now = Date.now();

    // Insert past one_month rules (preserve historical amounts).
    for (const pastMonthKey of pastMonthKeys) {
      await ctx.db.insert("finance_budget_rules", {
        userId,
        groupId: rule.groupId,
        categoryId: rule.categoryId,
        pillar: rule.pillar,
        kind: "one_month",
        amount: rule.amount,
        monthKey: pastMonthKey,
        budgetId: rule.budgetId,
        isActive: true,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Insert the from-month one_month rule (the deletion itself,
    // or a placeholder if fromAmount is non-zero).
    await ctx.db.insert("finance_budget_rules", {
      userId,
      groupId: rule.groupId,
      categoryId: rule.categoryId,
      pillar: rule.pillar,
      kind: "one_month",
      amount: fromAmount,
      monthKey: args.fromMonthKey,
      budgetId: rule.budgetId,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    // Archive the original rule.
    await ctx.db.patch(args.ruleId, {
      isDeleted: true,
      isActive: false,
      updatedAt: now,
    });

    return {
      ok: true,
      detached: true,
      pastPreserved: pastMonthKeys.length,
    };
  },
});

// ── Queries ────────────────────────────────────────────────────────────────

export const listBudgetRules = query({
  args: {
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
    pillar: v.optional(financePillarValidator),
    categoryId: v.optional(v.id("finance_categories")),
    /**
     * Filter by `budgetId`. When omitted, the user's active
     * budget (`users.activeBudgetId`) is used. Pass an explicit
     * value to scope the list to a specific budget (e.g. the
     * Presupuesto tab passes the active so the user sees the
     * rules of whichever budget they have activated). When the
     * active is null, the list is empty.
     */
    budgetId: v.optional(v.id("finance_budgets")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const visibleCategoryIds = await loadUserVisibleCategoryIds(
      ctx,
      userId,
      userGroupIds,
    );
    const visibleCategoryIdSet = new Set(visibleCategoryIds);
    // Resolve the budget filter. If the caller didn't pass one,
    // use the user's active. If neither is set, the list is
    // empty (the user has not activated a budget).
    let budgetIdFilter: Id<"finance_budgets"> | null = args.budgetId ?? null;
    if (!budgetIdFilter) {
      const user = await ctx.db.get(userId);
      budgetIdFilter = user?.activeBudgetId ?? null;
    }
    if (!budgetIdFilter) return [];
    const [budgetScoped, legacyUnbudgeted] = await Promise.all([
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetIdFilter))
        .take(MAX_SCOPED_QUERY_ROWS),
      ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", undefined))
        .take(MAX_SCOPED_QUERY_ROWS),
    ]);
    const all = [...budgetScoped, ...legacyUnbudgeted];
    const owned = all
      .filter((r) => !r.isDeleted)
      // Owner + group rules, plus rules whose target category is
      // reachable from a visible account (the "grantee created
      // this rule on a shared-account category" case). Without
      // the third clause, a rule attributed to a different
      // userId that targets a category used on a shared account
      // is invisible to the account owner.
      .filter(
        (r) =>
          r.userId === userId ||
          (r.groupId && userGroupIds.includes(r.groupId)) ||
          (r.categoryId !== undefined && visibleCategoryIdSet.has(r.categoryId)),
      )
      // Active-budget filter: only rules in the requested
      // budget are surfaced. Rules with `budgetId === null`
      // (unbudgeted) are invisible. one_month rules with
      // `budgetId === undefined` are excluded — legacy overrides
      // that were created before `setBudgetForMonth` was scoped
      // would leak across budgets. Fixed/goal rules with
      // `budgetId === undefined` are still surfaced for
      // backward-compat (matches `getBudgetTree`).
      .filter((r) => r.budgetId === budgetIdFilter ||
        (r.budgetId === undefined && r.kind !== "one_month"))
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .filter((r) => (args.categoryId ? r.categoryId === args.categoryId : true))
      .map((r) => ({
        ruleId: r._id,
        userId: r.userId,
        groupId: r.groupId,
        categoryId: r.categoryId,
        pillar: r.pillar,
        kind: r.kind,
        amount: r.amount,
        frequency: r.frequency,
        goalId: r.goalId,
        monthKey: r.monthKey,
        monthOfYear: r.monthOfYear,
        isActive: r.isActive,
        isShared: false as const,
        ownerId: r.userId,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));

    const scope = { scope: args.scope, groupId: args.groupId };
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, scope);
    const sharedRules = collectSharedDocs(sharedSnapshots, (s) => s.budgetRules);
    // Build the set of categories the grantee can see through
    // grants. `visibleCategoryIdSet` covers owned + visible-account
    // transactions/recurrings. We additionally include categories
    // from account-root grant snapshots, where the share contract
    // has already validated their visibility (e.g. via the
    // all-rules discovery path). Categories from budget-root or
    // category-root snapshots are excluded — they are the ones
    // we are filtering against.
    const accessibleCategoryIds = new Set(visibleCategoryIdSet);
    {
      const grantRows = await ctx.db
        .query("social_share_grants")
        .withIndex("by_grantee_domain", (q) =>
          q.eq("granteeId", userId).eq("root.domainId", "finance"),
        )
        .take(MAX_SCOPED_QUERY_ROWS);
      for (const g of grantRows) {
        if (!g.isActive || g.revokedAt) continue;
        if (g.root.entityType === "category") {
          accessibleCategoryIds.add(g.root.entityId as Id<"finance_categories">);
        }
      }
    }
    for (const snap of sharedSnapshots) {
      if (!snap.account) continue; // account-root only
      for (const c of snap.categories) {
        if (c) accessibleCategoryIds.add(c._id);
      }
      // Account-root grants also surface the owner's budget rules
      // via the all-rules discovery path. Those categories may not
      // be in snap.categories, so add them from the rules directly.
      for (const r of snap.budgetRules) {
        if (r && r.categoryId) accessibleCategoryIds.add(r.categoryId);
      }
    }
    const shared = sharedRules
      .filter((r) => !r.isDeleted)
      .filter(
        (r) =>
          r.categoryId === undefined || accessibleCategoryIds.has(r.categoryId),
      )
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .filter((r) => (args.categoryId ? r.categoryId === args.categoryId : true))
      .map((r) => ({
        ruleId: r._id,
        userId: r.userId,
        groupId: r.groupId,
        categoryId: r.categoryId,
        pillar: r.pillar,
        kind: r.kind,
        amount: r.amount,
        frequency: r.frequency,
        goalId: r.goalId,
        monthKey: r.monthKey,
        monthOfYear: r.monthOfYear,
        isActive: r.isActive,
        isShared: true as const,
        ownerId: r.userId,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));

    const seen = new Set<string>();
    return [...owned, ...shared].filter((r) => {
      if (seen.has(r.ruleId)) return false;
      seen.add(r.ruleId);
      return true;
    });
  },
});

export const listGoalRulesForUser = query({
  args: {
    pillar: v.optional(financePillarValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const all = await ctx.db.query("finance_budget_rules").take(MAX_SCOPED_QUERY_ROWS);
    return all
      .filter((r) => !r.isDeleted && r.isActive)
      .filter((r) => r.userId === userId)
      .filter((r) => r.kind === "goal")
      .filter((r) => (args.pillar ? r.pillar === args.pillar : true))
      .map((r) => ({
        ruleId: r._id,
        categoryId: r.categoryId,
        pillar: r.pillar,
        goalId: r.goalId,
      }));
  },
});

export const getRuleById = query({
  args: { ruleId: v.id("finance_budget_rules") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return null;
    const rule = await ctx.db.get(args.ruleId);
    if (!rule || rule.isDeleted) return null;
    // Mirrors the `assertUserCanWrite` policy: a grantee who can
    // SEE the rule via the share contract can also load it (so the
    // edit form pre-fills). The owner / group / bilateral-grant
    // checks are reused via `assertUserHasAccess` for the read
    // side; the share cascade (category ancestor + account-root)
    // is covered by `canReadSharedRule` below. Without this, a
    // grantee opening the "Editar" form on a shared rule got an
    // empty form (no pre-fill) AND the save click silently
    // no-op'd in `updateBudgetRule` (the form had no way to know
    // the grantee couldn't write).
    if (rule.userId !== userId) {
      const userGroupIds = await getUserGroupIds(ctx, userId);
      if (!(await canReadSharedRule(ctx, userId, userGroupIds, rule))) {
        return null;
      }
    }
    return {
      ruleId: rule._id,
      userId: rule.userId,
      categoryId: rule.categoryId,
      pillar: rule.pillar,
      kind: rule.kind,
      amount: rule.amount,
      frequency: rule.frequency,
      goalId: rule.goalId,
      monthKey: rule.monthKey,
      monthOfYear: rule.monthOfYear,
      isActive: rule.isActive,
      createdAt: rule.createdAt,
    };
  },
});

// ── Internal helper ────────────────────────────────────────────────────────

async function findActiveRule(
  ctx: any,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
  pillar: string,
  kind: "fixed" | "goal" | "one_month",
  /**
   * For yearly rules, scope the idempotency check to the
   * rule's `monthOfYear` so a yearly rule anchored to August
   * does not block a new yearly rule anchored to March on
   * the same category. Pass `undefined` for non-yearly
   * rules (or for yearly rules when you want the legacy
   * "one rule per (user, category, pillar, kind)"
   * semantics).
   */
  monthOfYear?: number,
): Promise<Doc<"finance_budget_rules"> | null> {
  const all = await ctx.db
    .query("finance_budget_rules")
    .withIndex("by_user_pillar_active", (q: any) =>
      q.eq("userId", userId).eq("pillar", pillar).eq("isActive", true),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  return (
    all.find(
      (r: Doc<"finance_budget_rules">) =>
        r.categoryId === categoryId &&
        r.kind === kind &&
        (monthOfYear === undefined || r.monthOfYear === monthOfYear),
    ) ?? null
  );
}

/**
 * Read-side counterpart of `assertUserCanWrite` for budget rules.
 * Used by `getRuleById` so a grantee opening the "Editar" form
 * on a shared rule can pre-fill the form fields. Mirrors the
 * share contract's two read cascades:
 *   - Any active account-root grant from the rule's owner → the
 *     grantee sees the rule (the share contract returns all of
 *     the owner's rules for an account-root grant), so they can
 *     also read it.
 *   - The grantee shares a group with the rule's owner → the
 *     grantee sees the rule (group rules surface via
 *     `loadActiveRules`), so they can also read it.
 *   - The grantee holds a category-root grant on the rule's
 *     category (direct or ancestor) → the share contract cascades
 *     depth 1 (children) and depth 2 (rules on parent + children).
 */
async function canReadSharedRule(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  rule: Doc<"finance_budget_rules">,
): Promise<boolean> {
  if (rule.groupId && userGroupIds.includes(rule.groupId)) return true;
  // Account-root cascade: any active account-root grant from the
  // rule's owner.
  const accountGrants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_domain", (q: any) =>
      q.eq("granteeId", userId).eq("root.domainId", "finance"),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  for (const g of accountGrants) {
    if (
      g.ownerId === rule.userId &&
      g.isActive &&
      !g.revokedAt &&
      g.root.entityType === "account"
    ) {
      return true;
    }
  }
  // Category-root cascade: walk up the rule's category tree.
  const visited = new Set<string>();
  let currentId: Id<"finance_categories"> | undefined = rule.categoryId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const grants = await ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_entity", (q: any) =>
        q.eq("granteeId", userId)
          .eq("root.domainId", "finance")
          .eq("root.entityType", "category")
          .eq("root.entityId", currentId!),
      )
      .take(1);
    if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) {
      return true;
    }
    const cat = await ctx.db.get(currentId);
    if (!cat) return false;
    const parentId = (cat.parentIds?.[0] ?? cat.parentId) as
      | Id<"finance_categories">
      | undefined;
    currentId = parentId;
  }
  return false;
}

void normalizeScopeArgs;
void ({} as ScopeArgs);
