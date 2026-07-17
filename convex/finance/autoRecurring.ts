// ── Daily auto-recurring cron ──────────────────────────────────────────────
//
// Walks every active finance_recurring row and, for each row whose
// frequency falls due today, inserts a finance_transactions row if
// none exists for (recurringId, dayKey) yet.
//
// ── Loan-specific behavior (plan §4.3) ──────────────────────────────────
//
// For a recurring linked to a loan (recurring.loanId set), the
// FIRST tick writes the prorated firstInstallment (loan.firstInstallment)
// and atomically patches loan.firstInstallmentConsumedAt = now.
// Every subsequent tick writes recurring.amount (= loan.currentInstallment,
// kept in sync by applyRateReview and recordAmortization).
//
// The presence of loan.firstInstallmentConsumedAt is the ONLY signal
// the cron uses to decide which amount to write. It is NOT derived
// from transaction history, so it stays correct even if the user
// later edits or deletes the first installment transaction (see the
// "deleting the first transaction does NOT re-prorate" test in
// finance.loans.test.ts).
//
// `_nowMs` is a test-only escape hatch that lets the integration
// test advance time deterministically; production callers omit it.

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { toDayKey } from "../shared/dateUtils";
import { applyTransactionToCreditCardCycle } from "./cycleAccumulation";
import { internalMutation } from "./functions";
import { resolveDayOfMonth } from "./recurring";
import { bumpWatermark } from "../sync/watermark";

function isDueToday(
  r: { frequency: string; dayOfMonth: number; dayOfWeek?: number; daysOfMonth?: number[]; interval?: number; monthOfYear?: number; createdAt: number },
  today: Date,
): boolean {
  const todayYear = today.getUTCFullYear();
  const todayMonth = today.getUTCMonth() + 1;
  const todayDate = today.getUTCDate();
  const todayDow = today.getUTCDay();

  switch (r.frequency) {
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
  args: {
    /**
     * Test-only escape hatch: advance the cron's "now" to a specific
     * UTC ms. In production this is omitted and defaults to Date.now().
     * The integration test uses it to deterministically land on the
     * firstInstallmentDayKey without waiting in real time.
     */
    _nowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args._nowMs ?? Date.now();
    const today = new Date(now);
    const dayKey = toDayKey(today);

    const allRecurring = await ctx.db.query("finance_recurring").take(500);
    const activeRecurring = allRecurring.filter((r) => r.isActive);

    let created = 0;
    let firstInstallmentsCreated = 0;
    const ownersToBump = new Set<Id<"users">>();

    for (const r of activeRecurring) {
      // billing_cycle rows are bookkeeping for the credit-card cycle
      // feature (see convex/finance/cycleClose.ts). The cycle close
      // owns them; the daily auto-recurring cron must not generate a
      // transaction for them.
      if (r.kind === "billing_cycle") continue;
      if (!isDueToday(r, today)) continue;
      // Defer-activated recurring: skip until the activation dayKey.
      if (r.activateFromDayKey && dayKey < r.activateFromDayKey) continue;

      // Monthly+ frequencies use month-level dedup so a manual
      // transaction created on a different day of the same month
      // prevents the cron from creating a duplicate. Daily / weekly /
      // semiMonthly keep exact-day dedup (multiple per month are
      // legitimate).
      const isSubMonthly = r.frequency === "daily" || r.frequency === "weekly" || r.frequency === "semiMonthly";
      const existing = isSubMonthly
        ? await ctx.db
            .query("finance_transactions")
            .withIndex("by_recurringId_dayKey", (q) => q.eq("recurringId", r._id).eq("dayKey", dayKey))
            .collect()
        : await ctx.db
            .query("finance_transactions")
            .withIndex("by_recurringId_dayKey", (q) =>
              q.eq("recurringId", r._id)
               .gte("dayKey", `${dayKey.slice(0, 7)}-01`)
               .lte("dayKey", `${dayKey.slice(0, 7)}-31`))
            .collect();
      // Skip if a transaction already exists for this recurring.
      if (existing.length > 0) continue;

      // ── Orphan adoption for monthly+ frequencies ──────────────
      // If no non-deleted transaction with this recurringId exists,
      // check for a manual transaction with the same account+category
      // in the month (no recurringId set). Adopt it by setting
      // recurringId so future dedup works and no duplicate is created.
      if (!isSubMonthly) {
        const monthByAccount = await ctx.db
          .query("finance_transactions")
          .withIndex("by_account_day", (q) =>
            q.eq("accountId", r.accountId)
             .gte("dayKey", `${dayKey.slice(0, 7)}-01`)
             .lte("dayKey", `${dayKey.slice(0, 7)}-31`))
          .collect();
        const orphan = monthByAccount.find(
          (tx) =>
            tx.categoryId === r.categoryId &&
            tx.userId === r.userId &&
            tx.recurringId === undefined,
        );
        if (orphan) {
          await ctx.db.patch(orphan._id, { recurringId: r._id, updatedAt: now });
          ownersToBump.add(r.userId);
          continue;
        }
      }

      // ── Loan-specific: prorated first installment ───────────────
      // If the recurring is linked to a loan and the first installment
      // has not yet been consumed, write the prorated amount and
      // set the flag atomically. After this, every tick writes
      // recurring.amount (= loan.currentInstallment, kept in sync
      // by applyRateReview / recordAmortization).
      //
      // Defensive fallback: when the sentinel is undefined, also check
      // whether real (non-deleted) transaction history already exists
      // for this recurringId. If it does, the sentinel should have been
      // set but wasn't (legacy loan created before the field existed, or
      // a future code path that forgets to set it). In that case, patch
      // the sentinel and use the regular amount instead of prorating.
      let amount = r.amount;
      if (r.loanId) {
        const loan = await ctx.db.get(r.loanId);
        if (loan && loan.firstInstallmentConsumedAt === undefined) {
          const priorRealTx = await ctx.db
            .query("finance_transactions")
            .withIndex("by_recurringId", (q) => q.eq("recurringId", r._id))
            .take(1);
          const hasPriorTx = priorRealTx.length > 0;
          if (hasPriorTx) {
            await ctx.db.patch(loan._id, {
              firstInstallmentConsumedAt: now,
              updatedAt: now,
            });
            ownersToBump.add(r.userId);
          } else {
            amount = loan.firstInstallment;
            await ctx.db.patch(loan._id, {
              firstInstallmentConsumedAt: now,
              updatedAt: now,
            });
            firstInstallmentsCreated++;
            ownersToBump.add(r.userId);
          }
        }
      }

      const txId = await ctx.db.insert("finance_transactions", {
        userId: r.userId,
        accountId: r.accountId,
        categoryId: r.categoryId,
        recurringId: r._id,
        ...(r.loanId ? { loanId: r.loanId } : {}),
        name: r.name,
        amount,
        kind: r.kind,
        dayKey,
        occurredAt: now,
        source: "auto",
        createdAt: now,
        updatedAt: now,
      });
      ownersToBump.add(r.userId);

      // Credit-card billing cycle: attribute the auto-generated tx to
      // the correct cycle (open, pending_payment, closed, or none).
      // No-op for non-credit accounts.
      await applyTransactionToCreditCardCycle(ctx, {
        _id: txId,
        accountId: r.accountId,
        amount,
        kind: r.kind,
        dayKey,
        occurredAt: now,
        userId: r.userId,
      }, +1);

      created++;
    }

    for (const userId of ownersToBump) {
      await bumpWatermark(ctx, userId);
    }

    return {
      processed: activeRecurring.length,
      created,
      firstInstallmentsCreated,
      dayKey,
    };
  },
});
