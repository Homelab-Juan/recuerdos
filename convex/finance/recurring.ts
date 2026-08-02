import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { toDayKey } from "../shared/dateUtils";
import { expectedOccurrencesInMonth, getMonthlyAmount, type RecurringFrequency } from "./budgetMath";
import { monthsInYear } from "./monthKeys";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedAccess";

const MAX_SCOPED_QUERY_ROWS = 300;

export { getMonthlyAmount, type RecurringFrequency } from "./budgetMath";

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
  kind: "income" | "expense";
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
  };
}

export async function getFinanceRecurring(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<Doc<"finance_recurring">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = existingSharedSnapshots ?? await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.recurring ?? []);
  }

  const accountsForFallback = await loadOwnedAccountIds(ctx, userId);

  const [sharedSnapshots, ownedRows, recurringsByAccount] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    ctx.db
      .query("finance_recurring")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    (async () => {
      if (accountsForFallback.length === 0) return [];
      const byAccount = await Promise.all(
        accountsForFallback.map((accountId) =>
          ctx.db
            .query("finance_recurring")
            .withIndex("by_accountId", (q) => q.eq("accountId", accountId),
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
    .withIndex("by_userId", (q) => q.eq("userId", userId),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  return accounts.map((a) => a._id);
}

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
  },
  handler: async (ctx, args): Promise<{
    byCategoryMonth: Record<string, Record<string, number>>;
    yearTotalByCategory: Record<string, number>;
  }> => {
    const userId = await requireAuth(ctx);
    if (!userId) {
      return { byCategoryMonth: {}, yearTotalByCategory: {} };
    }
        const scopeArgs = { scope: args.scope };
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
    const recurrings = await getFinanceRecurring(ctx, userId, scopeArgs, sharedSnapshots);

    const today = new Date();
    const months = monthsInYear(args.year);

    const byCategoryMonth: Record<string, Record<string, number>> = {};
    const yearTotalByCategory: Record<string, number> = {};

    for (const r of recurrings) {
      if (!r.isActive) continue;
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
    maxMonths: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return { upcoming: [] };

        const scopeArgs = { scope: args.scope };
    const maxMonths = args.maxMonths ?? 12;

    // Load shared snapshots once and thread through both
    // getFinanceRecurring and the shared-account transaction query.
    const sharedSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
    const recurrings = await getFinanceRecurring(ctx, userId, scopeArgs, sharedSnapshots);

    const active = recurrings.filter((r) => r.isActive && r.kind !== "billing_cycle");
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
      if (false || !tx.recurringId || !tx.dayKey) continue;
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
