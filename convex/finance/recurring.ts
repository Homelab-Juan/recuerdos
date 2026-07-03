import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedVisibility";
import { listFinanceTransactionsInMonth, requireAccessibleAccount } from "./transactionHelpers";
import { expectedOccurrencesInMonth } from "./budgetEngine";
import { monthsInYear } from "./monthKeys";
import { toDayKey } from "../shared/dateUtils";

const RECURRING_KINDS = ["income", "expense"] as const;
const RECURRING_KIND_SET = new Set<string>(RECURRING_KINDS);
const MAX_SCOPED_QUERY_ROWS = 300;

const RECURRING_FREQUENCIES = [
  "daily",
  "weekly",
  "semiMonthly",
  "monthly",
  "intervalMonths",
  "yearly",
  "intervalYears",
] as const;
const RECURRING_FREQUENCY_SET = new Set<string>(RECURRING_FREQUENCIES);

export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function resolveDayOfMonth(dayOfMonth: number, year: number, month: number): number {
  if (dayOfMonth === 0) return getLastDayOfMonth(year, month);
  return Math.min(dayOfMonth, getLastDayOfMonth(year, month));
}

/**
 * Returns all day-of-month numbers in the given (year, month) on which
 * this recurring fires, based purely on its frequency configuration.
 * Does NOT check whether a transaction already exists for that date.
 */
export function getDueDatesInMonth(
  r: {
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    createdAt: number;
  },
  year: number,
  month: number,
): number[] {
  switch (r.frequency) {
    case "daily": {
      const lastDay = getLastDayOfMonth(year, month);
      const dates: number[] = [];
      for (let d = 1; d <= lastDay; d++) dates.push(d);
      return dates;
    }
    case "weekly": {
      if (r.dayOfWeek === undefined) return [];
      const lastDay = getLastDayOfMonth(year, month);
      const dates: number[] = [];
      for (let d = 1; d <= lastDay; d++) {
        if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === r.dayOfWeek) {
          dates.push(d);
        }
      }
      return dates;
    }
    case "semiMonthly": {
      if (!r.daysOfMonth || r.daysOfMonth.length === 0) return [];
      const dates = r.daysOfMonth.map((d) => resolveDayOfMonth(d, year, month));
      return [...new Set(dates)].sort((a, b) => a - b);
    }
    case "monthly": {
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case "intervalMonths": {
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      const createdMonth = created.getUTCFullYear() * 12 + created.getUTCMonth();
      const currentMonth = year * 12 + (month - 1);
      if ((currentMonth - createdMonth) % interval !== 0) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case "yearly": {
      if (r.monthOfYear !== month) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case "intervalYears": {
      if (r.monthOfYear !== month) return [];
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      if ((year - created.getUTCFullYear()) % interval !== 0) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    default:
      return [];
  }
}

export type FinanceRecurringData = {
  name: string;
  amount: number;
  kind: (typeof RECURRING_KINDS)[number];
  frequency: RecurringFrequency;
  dayOfMonth: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
  hour: number | undefined;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
  loanId?: Id<"finance_loans">;
  groupId?: Id<"finance_groups">;
};

export type UpcomingRecurringEntry = {
  recurringId: Id<"finance_recurring">;
  name: string;
  amount: number;
  kind: "income" | "expense";
  frequency: string;
  dayOfMonth: number;
  daysOfMonth?: number[];
  dayOfWeek?: number;
  interval?: number;
  monthOfYear?: number;
  hour: number | undefined;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
  loanId?: Id<"finance_loans">;
  nextDayKey: string;
};

export function getMonthlyAmount(r: { frequency: RecurringFrequency; amount: number; interval?: number }): number {
  switch (r.frequency) {
    case "daily":
      return r.amount * 30.44;
    case "weekly":
      return r.amount * 4.33;
    case "semiMonthly":
      return r.amount * 2;
    case "monthly":
      return r.amount;
    case "intervalMonths":
      return r.amount / (r.interval ?? 1);
    case "yearly":
      return r.amount / 12;
    case "intervalYears":
      return r.amount / ((r.interval ?? 1) * 12);
  }
}

function validateFrequencyArgs(
  frequency: RecurringFrequency,
  dayOfMonth: number,
  dayOfWeek: number | undefined,
  daysOfMonth: number[] | undefined,
  interval: number | undefined,
  monthOfYear: number | undefined,
): void {
  if (!RECURRING_FREQUENCY_SET.has(frequency)) throw new Error("Frecuencia invalida");

  switch (frequency) {
    case "daily":
      break;
    case "weekly":
      if (dayOfWeek === undefined || dayOfWeek < 0 || dayOfWeek > 6) throw new Error("Dia de la semana invalido");
      break;
    case "semiMonthly":
      if (!daysOfMonth || daysOfMonth.length !== 2) throw new Error("Se requieren exactamente 2 dias del mes");
      for (const d of daysOfMonth) {
        if (d < 1 || d > 31) throw new Error("Dia del mes invalido");
      }
      break;
    case "monthly":
      if (dayOfMonth < 0 || dayOfMonth > 31) throw new Error("Dia del mes invalido");
      break;
    case "intervalMonths":
      if (dayOfMonth < 0 || dayOfMonth > 31) throw new Error("Dia del mes invalido");
      if (interval === undefined || interval < 2) throw new Error("Intervalo invalido");
      break;
    case "yearly":
      if (dayOfMonth < 1 || dayOfMonth > 31) throw new Error("Dia del mes invalido");
      if (monthOfYear === undefined || monthOfYear < 1 || monthOfYear > 12) throw new Error("Mes invalido");
      break;
    case "intervalYears":
      if (dayOfMonth < 1 || dayOfMonth > 31) throw new Error("Dia del mes invalido");
      if (monthOfYear === undefined || monthOfYear < 1 || monthOfYear > 12) throw new Error("Mes invalido");
      if (interval === undefined || interval < 2) throw new Error("Intervalo invalido");
      break;
  }
}

async function requireOwnedRecurring(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  recurringId: Id<"finance_recurring">,
): Promise<Doc<"finance_recurring">> {
  const recurring = await ctx.db.get(recurringId);
  if (!recurring || recurring.isDeleted) {
    throw new ConvexError({ code: "not_found" });
  }
  // The recurring's own userId / groupId check (the grantee
  // who created it, or any group member).
  if (recurring.userId === userId) return recurring;
  if (recurring.groupId && userGroupIds.includes(recurring.groupId)) return recurring;
  // Shared-account access: when the recurring's account is
  // accessible to the caller (the account is theirs, in their
  // group, or has been shared with them), they get both read
  // AND write access to the recurring. The v2 design rule:
  // "if the account is shared, everything that is created
  // referencing that account is automatically shared and is
  // write-enabled".
  if (recurring.accountId) {
    try {
      await requireAccessibleAccount(ctx, userId, userGroupIds, recurring.accountId);
      return recurring;
    } catch {
      // No access to the account either → fall through to the
      // not-found error below.
    }
  }
  throw new ConvexError({ code: "not_found" });
}

function readRecurringData(item: Doc<"finance_recurring">): FinanceRecurringData {
  if (item.kind === "billing_cycle") {
    // billing_cycle rows are owned by the credit-card cycle feature
    // and must be filtered out before reaching this helper. If we got
    // here, a caller forgot to filter. Throwing surfaces the bug
    // loudly instead of silently returning a row with the wrong kind.
    throw new Error(
      "readRecurringData called on a billing_cycle row; filter it out first",
    );
  }
  return {
    name: item.name,
    amount: item.amount,
    kind: item.kind,
    frequency: item.frequency,
    dayOfMonth: item.dayOfMonth,
    ...(item.dayOfWeek !== undefined ? { dayOfWeek: item.dayOfWeek } : {}),
    ...(item.daysOfMonth ? { daysOfMonth: item.daysOfMonth } : {}),
    ...(item.interval !== undefined ? { interval: item.interval } : {}),
    ...(item.monthOfYear !== undefined ? { monthOfYear: item.monthOfYear } : {}),
    hour: item.hour,
    accountId: item.accountId,
    categoryId: item.categoryId,
    ...(item.loanId ? { loanId: item.loanId } : {}),
    ...(item.groupId ? { groupId: item.groupId } : {}),
  };
}

export async function getFinanceRecurring(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<Doc<"finance_recurring">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = existingSharedSnapshots ?? await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.recurring ?? []);
  }

  // Shared-account access: recurrings on accounts the caller
  // can see (their own, in their group, or shared via grant).
  // Without this lookup, the account owner can't see
  // recurrings created by a grantee on their shared account.
  //
  // Read path: 1 indexed query per user-owned account via
  // `by_accountId_isDeleted` (bounded to 300 rows each by
  // MAX_SCOPED_QUERY_ROWS). The per-account N+1 is the only
  // way to surface recurrings the caller doesn't own but can
  // see through the account. The number of accounts per user is
  // typically small (1-20), so the cost is bounded.
  const accountsForFallback = await loadOwnedAccountIds(ctx, userId);

  const [sharedSnapshots, ownedRows, recurringsByAccount] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_recurring")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_recurring")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_recurring")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_recurring")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);
      return [...personalRows, ...groupedRows.flat()];
    })(),
    (async () => {
      if (accountsForFallback.length === 0) return [];
      const byAccount = await Promise.all(
        accountsForFallback.map((accountId) =>
          ctx.db
            .query("finance_recurring")
            .withIndex("by_accountId_isDeleted", (q) =>
              q.eq("accountId", accountId).eq("isDeleted", false),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
        ),
      );
      return byAccount.flat();
    })(),
  ]);

  const sharedRecurring = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.recurring ?? []);
  const seen = new Set<string>();
  return [...ownedRows, ...recurringsByAccount, ...sharedRecurring].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

/**
 * Account IDs the caller owns. Used by `getFinanceRecurring` to
 * scope the per-account recurring fallback — recurrings created
 * by a grantee on the caller's own shared account are visible
 * to the account owner through this lookup, even though the
 * recurring's `userId` is the grantee's. For users with no
 * accounts, returns an empty array (skipping the fallback).
 */
async function loadOwnedAccountIds(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Id<"finance_accounts">[]> {
  const accounts = await ctx.db
    .query("finance_accounts")
    .withIndex("by_userId_isDeleted", (q) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  return accounts.map((a) => a._id);
}

export const createRecurring = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    loanId: v.optional(v.id("finance_loans")),
    amount: v.number(),
    kind: v.union(v.literal("income"), v.literal("expense")),
    frequency: v.union(
      v.literal("daily"),
      v.literal("weekly"),
      v.literal("semiMonthly"),
      v.literal("monthly"),
      v.literal("intervalMonths"),
      v.literal("yearly"),
      v.literal("intervalYears"),
    ),
    dayOfMonth: v.number(),
    dayOfWeek: v.optional(v.number()),
    daysOfMonth: v.optional(v.array(v.number())),
    interval: v.optional(v.number()),
    monthOfYear: v.optional(v.number()),
    hour: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.amount > 0)) throw new Error("Importe invalido");
    if (args.hour < 0 || args.hour > 23) throw new Error("Hora invalida");
    if (!RECURRING_KIND_SET.has(args.kind)) throw new Error("Tipo invalido");
    validateFrequencyArgs(args.frequency, args.dayOfMonth, args.dayOfWeek, args.daysOfMonth, args.interval, args.monthOfYear);

    await requireAccessibleAccount(ctx, userId, userGroupIds, args.accountId);
    const recurringCat = await ctx.db.get(args.categoryId);
    if (!recurringCat) throw new ConvexError({ code: "not_found" });

    const now = Date.now();

    // Resolve the user's active budget for the linked rule.
    let budgetId: Id<"finance_budgets"> | null = null;
    const user = await ctx.db.get(userId);
    budgetId = user?.activeBudgetId ?? null;

    // Derive pillar from recurring kind.
    const pillar = args.kind === "income" ? "income" : "expense";

    // Check if a budget rule already exists for this category.
    const existingRule = await ctx.db.query("finance_budget_rules")
      .withIndex("by_user_category", (q) => q.eq("userId", userId).eq("categoryId", args.categoryId))
      .first();

    let budgetRuleId: Id<"finance_budget_rules"> | undefined;

    if (existingRule) {
      // Rule exists — link to it if it's active and matches pillar.
      if (existingRule.isActive && existingRule.pillar === pillar && !existingRule.isDeleted) {
        budgetRuleId = existingRule._id;
      }
    } else if (budgetId) {
      // No rule exists — create a linked fixed budget rule.
      const ruleId = await ctx.db.insert("finance_budget_rules", {
        userId,
        groupId: args.groupId,
        categoryId: args.categoryId,
        budgetId,
        pillar,
        kind: "fixed",
        amount: args.amount,
        frequency: args.frequency,
        monthOfYear: args.monthOfYear,
        isActive: true,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      budgetRuleId = ruleId;
    }

    const id = await ctx.db.insert("finance_recurring", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      loanId: args.loanId,
      budgetRuleId,
      name: args.name.trim(),
      amount: args.amount,
      kind: args.kind,
      frequency: args.frequency,
      dayOfMonth: args.dayOfMonth,
      dayOfWeek: args.dayOfWeek,
      daysOfMonth: args.daysOfMonth,
      interval: args.interval,
      monthOfYear: args.monthOfYear,
      hour: args.hour,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateRecurring = mutation({
  args: {
    recurringId: v.id("finance_recurring"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),
    categoryId: v.optional(v.id("finance_categories")),
    name: v.optional(v.string()),
    amount: v.optional(v.number()),
    kind: v.optional(v.union(v.literal("income"), v.literal("expense"))),
    frequency: v.optional(v.union(
      v.literal("daily"),
      v.literal("weekly"),
      v.literal("semiMonthly"),
      v.literal("monthly"),
      v.literal("intervalMonths"),
      v.literal("yearly"),
      v.literal("intervalYears"),
    )),
    dayOfMonth: v.optional(v.number()),
    dayOfWeek: v.optional(v.number()),
    daysOfMonth: v.optional(v.array(v.number())),
    interval: v.optional(v.number()),
    monthOfYear: v.optional(v.number()),
    hour: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const recurring = await requireOwnedRecurring(ctx, userId, userGroupIds, args.recurringId);

    if (recurring.loanId) {
      throw new Error("No se puede editar un pago recurrente vinculado a un prestamo");
    }

    if (args.groupId !== undefined && args.groupId !== recurring.groupId) {
      throw new Error("No se permite mover entre scopes");
    }

    const nextName = args.name !== undefined ? args.name.trim() : recurring.name;
    const nextAmount = args.amount ?? recurring.amount;
    const nextKind = args.kind ?? recurring.kind;
    const nextFrequency = args.frequency ?? recurring.frequency;
    const nextDayOfMonth = args.dayOfMonth ?? recurring.dayOfMonth;
    const nextDayOfWeek = args.dayOfWeek ?? recurring.dayOfWeek;
    const nextDaysOfMonth = args.daysOfMonth ?? recurring.daysOfMonth;
    const nextInterval = args.interval ?? recurring.interval;
    const nextMonthOfYear = args.monthOfYear ?? recurring.monthOfYear;
    const nextHour = args.hour ?? recurring.hour ?? 9;

    if (!(nextAmount > 0)) throw new Error("Importe invalido");
    if (nextHour < 0 || nextHour > 23) throw new Error("Hora invalida");
    if (!RECURRING_KIND_SET.has(nextKind)) throw new Error("Tipo invalido");
    validateFrequencyArgs(nextFrequency, nextDayOfMonth, nextDayOfWeek, nextDaysOfMonth, nextInterval, nextMonthOfYear);

    const now = Date.now();

    // Derive pillar from the (possibly updated) kind.
    const nextPillar = nextKind === "income" ? "income" : "expense";

    // Sync the linked budget rule if amount, frequency, category, or monthOfYear changed.
    if (recurring.budgetRuleId) {
      const rule = await ctx.db.get(recurring.budgetRuleId);
      if (rule && rule.isActive && !rule.isDeleted) {
        const amountChanged = args.amount !== undefined && args.amount !== recurring.amount;
        const frequencyChanged = args.frequency !== undefined && args.frequency !== recurring.frequency;
        const categoryChanged = args.categoryId !== undefined && args.categoryId !== recurring.categoryId;
        const monthOfYearChanged = args.monthOfYear !== undefined && args.monthOfYear !== recurring.monthOfYear;

        if (amountChanged || frequencyChanged || categoryChanged || monthOfYearChanged) {
          await ctx.db.patch(recurring.budgetRuleId, {
            amount: nextAmount,
            frequency: nextFrequency,
            categoryId: args.categoryId ?? recurring.categoryId,
            pillar: nextPillar,
            monthOfYear: nextMonthOfYear,
            updatedAt: now,
          });
        }
      }
    }

    await ctx.db.patch(recurring._id, {
      groupId: args.groupId ?? recurring.groupId,
      accountId: args.accountId ?? recurring.accountId,
      categoryId: args.categoryId ?? recurring.categoryId,
      name: nextName,
      amount: nextAmount,
      kind: nextKind,
      frequency: nextFrequency,
      dayOfMonth: nextDayOfMonth,
      dayOfWeek: nextDayOfWeek,
      daysOfMonth: nextDaysOfMonth,
      interval: nextInterval,
      monthOfYear: nextMonthOfYear,
      hour: nextHour,
      isActive: args.isActive ?? recurring.isActive,
      updatedAt: now,
    });

    return { ok: true };
  },
});

export const deleteRecurring = mutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const recurring = await requireOwnedRecurring(ctx, userId, userGroupIds, args.recurringId);

    if (recurring.loanId) {
      throw new Error("No se puede eliminar un pago recurrente vinculado a un prestamo");
    }

    const now = Date.now();

    // Delete the linked budget rule if it exists.
    if (recurring.budgetRuleId) {
      const rule = await ctx.db.get(recurring.budgetRuleId);
      if (rule && !rule.isDeleted) {
        await ctx.db.patch(recurring.budgetRuleId, {
          isDeleted: true,
          isActive: false,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(recurring._id, {
      isDeleted: true,
      updatedAt: now,
    });

    return { ok: true };
  },
});

export const listRecurring = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };

    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
    const recurring = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots);

    let recurringTxById: Map<Id<"finance_recurring">, number> | undefined;
    if (args.monthKey) {
      const transactions = await listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey, sharedSnapshots);
      recurringTxById = new Map();
      for (const tx of transactions) {
        if (!tx.recurringId) continue;
        recurringTxById.set(tx.recurringId, (recurringTxById.get(tx.recurringId) ?? 0) + tx.amount);
      }
    }

    const rows = recurring
      .filter((r) => !r.isDeleted && r.kind !== "billing_cycle")
      .map((r) => {
        const data = readRecurringData(r);
        const actualAmount = recurringTxById?.get(r._id);
        return {
          recurringId: r._id,
          userId: r.userId,
          name: data.name,
          amount: data.amount,
          kind: data.kind,
          frequency: data.frequency,
          dayOfMonth: data.dayOfMonth,
          ...(data.dayOfWeek !== undefined ? { dayOfWeek: data.dayOfWeek } : {}),
          ...(data.daysOfMonth ? { daysOfMonth: data.daysOfMonth } : {}),
          ...(data.interval !== undefined ? { interval: data.interval } : {}),
          ...(data.monthOfYear !== undefined ? { monthOfYear: data.monthOfYear } : {}),
          hour: data.hour,
          accountId: data.accountId,
          categoryId: data.categoryId,
          ...(data.loanId ? { loanId: data.loanId } : {}),
          ...(actualAmount !== undefined ? { actualAmount } : {}),
        };
      });

    return { recurring: rows };
  },
});

/**
 * Year-shaped projection of the recurring rows. For each
 * active recurring, computes the projected amount for each
 * month of `year` using the same `expectedOccurrencesInMonth`
 * kernel the engine uses for the per-month "pending"
 * contribution. Aggregates by `(categoryId, monthKey)`.
 *
 * The output is what the Year Budget Grid View renders as
 * the muted sub-line under each budgeted cell — "what's
 * scheduled to recur" for that category and month.
 *
 * The amounts are always non-negative (the engine treats
 * income as positive and expense as positive here, and the
 * sign convention is applied at the call site — same as
 * the engine's per-month projection in `budgetTree.ts`).
 */
export const getRecurringYearProjection = query({
  args: {
    year: v.number(),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args): Promise<{
    byCategoryMonth: Record<string, Record<string, number>>;
    yearTotalByCategory: Record<string, number>;
  }> => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return { byCategoryMonth: {}, yearTotalByCategory: {} };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
    const recurrings = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots);

    const today = new Date();
    const months = monthsInYear(args.year);

    const byCategoryMonth: Record<string, Record<string, number>> = {};
    const yearTotalByCategory: Record<string, number> = {};

    for (const r of recurrings) {
      if (r.isDeleted || !r.isActive) continue;
      // Loan-attached recurrings are excluded from the
      // engine's "pending" projection (see `budgetTree.ts`).
      // Mirror the same exclusion here.
      if (r.loanId) continue;
      for (const monthKey of months) {
        const occurrences = expectedOccurrencesInMonth(r, monthKey, today);
        if (occurrences === 0) continue;
        const amount = r.amount * occurrences;
        if (!byCategoryMonth[r.categoryId]) {
          byCategoryMonth[r.categoryId] = {};
        }
        const cell = byCategoryMonth[r.categoryId];
        cell[monthKey] = (cell[monthKey] ?? 0) + amount;
        yearTotalByCategory[r.categoryId] =
          (yearTotalByCategory[r.categoryId] ?? 0) + amount;
      }
    }

    return { byCategoryMonth, yearTotalByCategory };
  },
});

function isDueOn(
  r: {
    frequency: string;
    dayOfMonth: number;
    dayOfWeek?: number;
    daysOfMonth?: number[];
    interval?: number;
    monthOfYear?: number;
    createdAt: number;
  },
  date: Date,
): boolean {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const dow = date.getUTCDay();

  switch (r.frequency) {
    case "daily":
      return true;
    case "weekly":
      return r.dayOfWeek === dow;
    case "semiMonthly": {
      if (!r.daysOfMonth || r.daysOfMonth.length !== 2) return false;
      const d1 = resolveDayOfMonth(r.daysOfMonth[0], year, month);
      const d2 = resolveDayOfMonth(r.daysOfMonth[1], year, month);
      return day === d1 || day === d2;
    }
    case "monthly": {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      return day === targetDay;
    }
    case "intervalMonths": {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      if (day !== targetDay) return false;
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      const createdMonth = created.getUTCFullYear() * 12 + created.getUTCMonth();
      const currentMonth = year * 12 + (month - 1);
      return (currentMonth - createdMonth) % interval === 0;
    }
    case "yearly": {
      if (r.monthOfYear !== month) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      return day === targetDay;
    }
    case "intervalYears": {
      if (r.monthOfYear !== month) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      if (day !== targetDay) return false;
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      return (year - created.getUTCFullYear()) % interval === 0;
    }
    default:
      return false;
  }
}

/**
 * Finds the next upcoming occurrence(s) for a single recurring.
 *
 * - daily / weekly: scans day-by-day (14 / 56 days ahead)
 * - semiMonthly: scans month-by-month, collecting all due dates in the
 *   first month that has any (user wants "all for the month")
 * - monthly / intervalMonths / yearly / intervalYears: scans up to 12
 *   months, returns a single date (the very next occurrence)
 */
function findNextDueDates(
  r: {
    _id: Id<"finance_recurring">;
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    createdAt: number;
  },
  today: Date,
  todayDayKey: string,
  existingKeys: Set<string>,
  coveredMonths: Set<string>,
  maxMonths: number,
): string[] {
  const recurringId = r._id;

  if (r.frequency === "daily") {
    const keys: string[] = [];
    for (let offset = 0; offset < 14; offset++) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset));
      const dayKey = toDayKey(d);
      if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
        keys.push(dayKey);
      }
    }
    return keys;
  }

  if (r.frequency === "weekly") {
    const keys: string[] = [];
    for (let offset = 0; offset < 56; offset++) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset));
      if (isDueOn(r, d)) {
        const dayKey = toDayKey(d);
        if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
          keys.push(dayKey);
        }
      }
    }
    return keys;
  }

  // semiMonthly, monthly, intervalMonths, yearly, intervalYears → month-by-month scan
  const isMonthlyPlus =
    r.frequency === "monthly" || r.frequency === "intervalMonths" ||
    r.frequency === "yearly" || r.frequency === "intervalYears";
  const keys: string[] = [];

  for (let offset = 0; offset < maxMonths; offset++) {
    const targetYear = today.getUTCFullYear() + Math.floor((today.getUTCMonth() + offset) / 12);
    const targetMonth = ((today.getUTCMonth() + offset) % 12) + 1;
    const monthKey = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;

    // For monthly+ frequencies use month-level dedup so a manual tx on
    // a different day of the same month prevents showing a duplicate
    // upcoming entry (e.g. user creates June 27 manually → June 28 not
    // shown → next is July 28). SemiMonthly keeps exact-day dedup.
    if (isMonthlyPlus && coveredMonths.has(`${recurringId}:${monthKey}`)) {
      continue;
    }

    const dueDays = getDueDatesInMonth(r, targetYear, targetMonth);
    for (const day of dueDays) {
      const dayKey = `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (dayKey >= todayDayKey) {
        if (isMonthlyPlus) {
          // Already checked coveredMonths above; no further dedup needed
          keys.push(dayKey);
        } else {
          // semiMonthly: exact-day dedup
          if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
            keys.push(dayKey);
          }
        }
      }
    }

    if (keys.length > 0) {
      if (isMonthlyPlus) {
        // monthly+ → take only the first found date and stop
        return [keys[0]];
      }
      // semiMonthly → take all dates in this month, stop
      return keys;
    }
  }

  return [];
}

export const getUpcomingRecurring = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    maxMonths: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return { upcoming: [] };

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };
    const maxMonths = args.maxMonths ?? 12;

    // Load shared snapshots once and thread through both
    // getFinanceRecurring and the shared-account transaction query.
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
    const recurrings = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs, sharedSnapshots);

    const active = recurrings.filter((r) => !r.isDeleted && r.isActive && r.kind !== "billing_cycle");
    const activeIds = new Set(active.map((r) => r._id));
    if (activeIds.size === 0) {
      return { upcoming: [] };
    }

    // Collect existing (recurringId, dayKey) for exact-day dedup (daily,
    // weekly, semiMonthly) and (recurringId, monthKey) for month-level
    // dedup (monthly+). Bounded to the user's transactions over a
    // generous time window (1y back, 1y forward from today) so the
    // query stays indexed and small. `maxMonths` is bounded to 12 on
    // the call site, so 2y back + 1y forward covers every day the UI
    // can ask about even for a yearly recurring.
    const existingKeys = new Set<string>();
    const coveredMonths = new Set<string>();
    const today = new Date();
    const startMs = Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), 1);
    const endMs = Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth() + 1, 1);
    const ownTxs = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_time", (q) =>
        q.eq("userId", userId).gte("occurredAt", startMs).lt("occurredAt", endMs),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    // Reuse the same shared snapshots instead of loading them again.
    const sharedAccountIds = new Set(
      sharedSnapshots
        .map((s) => s.account?._id)
        .filter((id): id is Id<"finance_accounts"> => id !== undefined),
    );
    const sharedTxs: Doc<"finance_transactions">[] = [];
    if (sharedAccountIds.size > 0) {
      const sharedResults = await Promise.all(
        Array.from(sharedAccountIds).map((accountId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_account_day", (q) =>
              q.eq("accountId", accountId)
                .gte("dayKey", new Date(startMs).toISOString().slice(0, 10))
                .lt("dayKey", new Date(endMs).toISOString().slice(0, 10)),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
        ),
      );
      for (const rows of sharedResults) sharedTxs.push(...rows);
    }
    const seenTxIds = new Set<string>();
    for (const tx of [...ownTxs, ...sharedTxs]) {
      if (seenTxIds.has(tx._id)) continue;
      seenTxIds.add(tx._id);
      if (tx.deletedAt !== undefined || !tx.recurringId || !tx.dayKey) continue;
      if (!activeIds.has(tx.recurringId)) continue;
      existingKeys.add(`${tx.recurringId}:${tx.dayKey}`);
      coveredMonths.add(`${tx.recurringId}:${tx.dayKey.slice(0, 7)}`);
    }

    const todayDayKey = toDayKey(today);
    const entries: UpcomingRecurringEntry[] = [];

    for (const r of active) {
      const data = readRecurringData(r);
      const dueKeys = findNextDueDates(
        {
          _id: r._id,
          frequency: data.frequency,
          dayOfMonth: data.dayOfMonth,
          daysOfMonth: data.daysOfMonth,
          dayOfWeek: data.dayOfWeek,
          interval: data.interval,
          monthOfYear: data.monthOfYear,
          createdAt: r.createdAt,
        },
        today,
        todayDayKey,
        existingKeys,
        coveredMonths,
        maxMonths,
      );

      for (const dayKey of dueKeys) {
        entries.push({
          recurringId: r._id,
          name: data.name,
          amount: data.amount,
          kind: data.kind,
          frequency: data.frequency,
          dayOfMonth: data.dayOfMonth,
          daysOfMonth: data.daysOfMonth,
          dayOfWeek: data.dayOfWeek,
          interval: data.interval,
          monthOfYear: data.monthOfYear,
          hour: data.hour,
          accountId: data.accountId,
          categoryId: data.categoryId,
          loanId: data.loanId,
          nextDayKey: dayKey,
        });
      }
    }

    entries.sort((a, b) => a.nextDayKey.localeCompare(b.nextDayKey));
    return { upcoming: entries.slice(0, 50) };
  },
});
