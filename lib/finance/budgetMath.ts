// ── Budget math — pure helpers shared between Convex and local-first engine ──
//
// This module contains ONLY pure functions with no Convex runtime
// dependencies. It is imported by both `convex/finance/*` and
// `lib/repositories/finance/*` so the local-first mirror does not drift
// from the backend source of truth.

export type RecurringFrequency =
  | "manual"
  | "daily"
  | "weekly"
  | "semiMonthly"
  | "monthly"
  | "intervalMonths"
  | "yearly"
  | "intervalYears";

export function getMonthlyAmount(r: {
  frequency: RecurringFrequency;
  amount: number;
  interval?: number;
}): number {
  switch (r.frequency) {
    case "manual":
      return 0;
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

export type ExpectedOccurrencesInput = {
  frequency: string;
  dayOfMonth: number;
  daysOfMonth?: number[];
  dayOfWeek?: number;
};

export function expectedOccurrencesInMonth(
  r: ExpectedOccurrencesInput,
  monthKey: string,
  today: Date,
): number {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 0;

  const todayKey = today.toISOString().slice(0, 10);
  const monthEnd = new Date(Date.UTC(y, m, 1));

  switch (r.frequency as RecurringFrequency) {
    case "manual":
      return 0;
    case "daily": {
      const todayMonth = today.getUTCMonth() + 1;
      const todayYear = today.getUTCFullYear();
      if (todayYear !== y || todayMonth !== m) return 0;
      const daysLeft = Math.max(
        0,
        Math.floor((monthEnd.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)),
      );
      return daysLeft;
    }
    case "weekly": {
      const todayMonth = today.getUTCMonth() + 1;
      const todayYear = today.getUTCFullYear();
      if (todayYear !== y || todayMonth !== m) return 0;
      if (r.dayOfWeek === undefined) return 0;
      return Math.min(
        4,
        Math.max(
          0,
          Math.floor((monthEnd.getTime() - today.getTime()) / (7 * 24 * 60 * 60 * 1000)),
        ),
      );
    }
    case "monthly":
    case "intervalMonths": {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case "yearly":
    case "intervalYears": {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case "semiMonthly": {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      if (!r.daysOfMonth) return 0;
      const todayDay = today.getUTCDate();
      return r.daysOfMonth.filter((d) => d > todayDay).length;
    }
  }
  return 0;
}

export function isBudgetedTransaction<T extends { kind: string; excludeFromBudget?: boolean }>(
  tx: T,
): boolean {
  if (tx.excludeFromBudget === true) return false;
  if (tx.kind === "transfer" || tx.kind === "initial_balance") return false;
  return true;
}
