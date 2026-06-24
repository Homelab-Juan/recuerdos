import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";
import { listFinanceTransactionsInMonth, requireAccessibleAccount } from "./transactionHelpers";
import { expectedOccurrencesInMonth } from "./presupuestoEngine";
import { monthsInYear } from "./monthKeys";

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
    throw new Error("Elemento no encontrado");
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
  throw new Error("Elemento no encontrado");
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
): Promise<Doc<"finance_recurring">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.recurring ?? []);
  }

  const [sharedSnapshots, ownedRows, recurringsByAccount] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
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
    // Shared-account access: recurrings on accounts the caller
    // can see (their own, in their group, or shared via grant).
    // Without this lookup, the account owner can't see
    // recurrings created by a grantee on their shared account.
    (async () => {
      const userAccounts = await ctx.db
        .query("finance_accounts")
        .withIndex("by_userId_isDeleted", (q) =>
          q.eq("userId", userId).eq("isDeleted", false),
        )
        .take(MAX_SCOPED_QUERY_ROWS);
      const byAccount = await Promise.all(
        userAccounts.map((account) =>
          ctx.db
            .query("finance_recurring")
            .withIndex("by_accountId_isDeleted", (q) =>
              q.eq("accountId", account._id).eq("isDeleted", false),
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

    const now = Date.now();
    const id = await ctx.db.insert("finance_recurring", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      loanId: args.loanId,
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

    const recurring = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs);

    let recurringTxById: Map<Id<"finance_recurring">, number> | undefined;
    if (args.monthKey) {
      const transactions = await listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey);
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
    const recurrings = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs);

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
