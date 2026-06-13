import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { toDayKey } from "../shared/dateUtils";
import type { RecurringFrequency } from "./recurring";

function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function resolveDayOfMonth(dayOfMonth: number, year: number, month: number): number {
  if (dayOfMonth === 0) return getLastDayOfMonth(year, month);
  return Math.min(dayOfMonth, getLastDayOfMonth(year, month));
}

function isDueToday(r: Doc<"finance_recurring">, today: Date): boolean {
  const todayYear = today.getUTCFullYear();
  const todayMonth = today.getUTCMonth() + 1;
  const todayDate = today.getUTCDate();
  const todayDow = today.getUTCDay();

  switch (r.frequency as RecurringFrequency) {
    case "daily":
      return true;

    case "weekly":
      return r.dayOfWeek === todayDow;

    case "semiMonthly": {
      if (!r.daysOfMonth || r.daysOfMonth.length !== 2) return false;
      const d1 = resolveDayOfMonth(r.daysOfMonth[0], todayYear, todayMonth);
      const d2 = resolveDayOfMonth(r.daysOfMonth[1], todayYear, todayMonth);
      return todayDate === d1 || todayDate === d2;
    }

    case "monthly": {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, todayYear, todayMonth);
      return todayDate === targetDay;
    }

    case "intervalMonths": {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, todayYear, todayMonth);
      if (todayDate !== targetDay) return false;
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      const createdMonth = created.getUTCFullYear() * 12 + created.getUTCMonth();
      const currentMonth = todayYear * 12 + (todayMonth - 1);
      return (currentMonth - createdMonth) % interval === 0;
    }

    case "yearly": {
      if (r.monthOfYear !== todayMonth) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, todayYear, todayMonth);
      return todayDate === targetDay;
    }

    case "intervalYears": {
      if (r.monthOfYear !== todayMonth) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, todayYear, todayMonth);
      if (todayDate !== targetDay) return false;
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      return (todayYear - created.getUTCFullYear()) % interval === 0;
    }

    default:
      return false;
  }
}

export const processRecurringDueDates = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const today = new Date(now);
    const dayKey = toDayKey(today);

    const allRecurring = await ctx.db.query("finance_recurring").take(500);
    const activeRecurring = allRecurring.filter((r) => !r.isDeleted && r.isActive);

    let created = 0;

    for (const r of activeRecurring) {
      if (!isDueToday(r, today)) continue;

      const existing = await ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId_dayKey", (q) => q.eq("recurringId", r._id).eq("dayKey", dayKey))
        .first();

      if (existing) continue;

      await ctx.db.insert("finance_transactions", {
        userId: r.userId,
        groupId: r.groupId,
        accountId: r.accountId,
        categoryId: r.categoryId,
        recurringId: r._id,
        name: r.name,
        amount: r.amount,
        kind: r.kind,
        dayKey,
        occurredAt: now,
        source: "auto",
        deletedAt: undefined,
        createdAt: now,
        updatedAt: now,
      });

      created++;
    }

    return { processed: activeRecurring.length, created, dayKey };
  },
});
