import { describe, expect, it } from 'vitest';
import {
  expectedOccurrencesInMonth,
  getMonthlyAmount,
  isBudgetedTransaction,
  type RecurringFrequency,
} from './budgetMath';

// ── Snapshot reference implementations ───────────────────────────────────
//
// These are the exact implementations that lived in
// `lib/repositories/finance/budgetEngine.ts` before they were extracted
// into the shared `budgetMath.ts` module. Keeping them here as a
// reference lets us prove the shared module did not change behavior.

function refGetMonthlyAmount(r: {
  frequency: RecurringFrequency;
  amount: number;
  interval?: number;
}): number {
  switch (r.frequency) {
    case 'manual':
      return 0;
    case 'daily':
      return r.amount * 30.44;
    case 'weekly':
      return r.amount * 4.33;
    case 'semiMonthly':
      return r.amount * 2;
    case 'monthly':
      return r.amount;
    case 'intervalMonths':
      return r.amount / (r.interval ?? 1);
    case 'yearly':
      return r.amount / 12;
    case 'intervalYears':
      return r.amount / ((r.interval ?? 1) * 12);
  }
}

function refExpectedOccurrencesInMonth(
  r: {
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
  },
  monthKey: string,
  today: Date,
): number {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 0;

  const todayKey = today.toISOString().slice(0, 10);
  const monthEnd = new Date(Date.UTC(y, m, 1));

  switch (r.frequency as RecurringFrequency) {
    case 'daily': {
      const todayMonth = today.getUTCMonth() + 1;
      const todayYear = today.getUTCFullYear();
      if (todayYear !== y || todayMonth !== m) return 0;
      const daysLeft = Math.max(
        0,
        Math.floor((monthEnd.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)),
      );
      return daysLeft;
    }
    case 'weekly': {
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
    case 'monthly':
    case 'intervalMonths': {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case 'yearly':
    case 'intervalYears': {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      const todayDay = today.getUTCDate();
      return r.dayOfMonth > todayDay ? 1 : 0;
    }
    case 'semiMonthly': {
      if (todayKey.slice(0, 7) !== monthKey) return 0;
      if (!r.daysOfMonth) return 0;
      const todayDay = today.getUTCDate();
      return r.daysOfMonth.filter((d) => d > todayDay).length;
    }
  }
  return 0;
}

function refIsBudgetedTransaction(tx: {
  kind: string;
  excludeFromBudget?: boolean;
}): boolean {
  if (tx.excludeFromBudget === true) return false;
  if (tx.kind === 'transfer' || tx.kind === 'initial_balance') return false;
  return true;
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('budgetMath: getMonthlyAmount', () => {
  it.each([
    { frequency: 'daily', amount: 10, expected: 304.4 },
    { frequency: 'weekly', amount: 50, expected: 216.5 },
    { frequency: 'semiMonthly', amount: 100, expected: 200 },
    { frequency: 'monthly', amount: 500, expected: 500 },
    { frequency: 'intervalMonths', amount: 200, interval: 2, expected: 100 },
    { frequency: 'yearly', amount: 1200, expected: 100 },
    { frequency: 'intervalYears', amount: 2400, interval: 2, expected: 100 },
  ] as { frequency: RecurringFrequency; amount: number; interval?: number; expected: number }[])(
    'matches reference for %s ($amount)',
    ({ frequency, amount, interval, expected }) => {
      const result = getMonthlyAmount({ frequency, amount, interval });
      const ref = refGetMonthlyAmount({ frequency, amount, interval });
      expect(result).toBe(ref);
      expect(result).toBeCloseTo(expected, 10);
    },
  );
});

describe('budgetMath: expectedOccurrencesInMonth', () => {
  it.each([
    {
      name: 'monthly before dayOfMonth',
      r: { frequency: 'monthly', dayOfMonth: 20, dayOfWeek: undefined, daysOfMonth: undefined },
      monthKey: '2026-07',
      today: new Date(Date.UTC(2026, 6, 15)),
      expected: 1,
    },
    {
      name: 'monthly after dayOfMonth',
      r: { frequency: 'monthly', dayOfMonth: 10, dayOfWeek: undefined, daysOfMonth: undefined },
      monthKey: '2026-07',
      today: new Date(Date.UTC(2026, 6, 15)),
      expected: 0,
    },
    {
      name: 'semiMonthly with two future dates',
      r: { frequency: 'semiMonthly', dayOfMonth: 1, daysOfMonth: [5, 25] },
      monthKey: '2026-07',
      today: new Date(Date.UTC(2026, 6, 4)),
      expected: 2,
    },
    {
      name: 'daily counts remaining days',
      r: { frequency: 'daily', dayOfMonth: 1, dayOfWeek: undefined, daysOfMonth: undefined },
      monthKey: '2026-07',
      today: new Date(Date.UTC(2026, 6, 15)),
      expected: 17,
    },
    {
      name: 'weekly caps at 4',
      r: { frequency: 'weekly', dayOfMonth: 1, dayOfWeek: 3, daysOfMonth: undefined },
      monthKey: '2026-07',
      today: new Date(Date.UTC(2026, 6, 1)),
      expected: 4,
    },
    {
      name: 'different month returns 0',
      r: { frequency: 'monthly', dayOfMonth: 1, dayOfWeek: undefined, daysOfMonth: undefined },
      monthKey: '2026-08',
      today: new Date(Date.UTC(2026, 6, 15)),
      expected: 0,
    },
  ])(`$name`, ({ r, monthKey, today, expected }) => {
    const result = expectedOccurrencesInMonth(r, monthKey, today);
    const ref = refExpectedOccurrencesInMonth(r, monthKey, today);
    expect(result).toBe(ref);
    expect(result).toBe(expected);
  });
});

describe('budgetMath: isBudgetedTransaction', () => {
  it.each([
    { tx: { kind: 'income' }, expected: true },
    { tx: { kind: 'expense' }, expected: true },
    { tx: { kind: 'transfer' }, expected: false },
    { tx: { kind: 'initial_balance' }, expected: false },
    { tx: { kind: 'income', excludeFromBudget: true }, expected: false },
    { tx: { kind: 'expense', excludeFromBudget: false }, expected: true },
  ])(`$tx.kind (excludeFromBudget=$tx.excludeFromBudget) => $expected`, ({ tx, expected }) => {
    const result = isBudgetedTransaction(tx);
    const ref = refIsBudgetedTransaction(tx);
    expect(result).toBe(ref);
    expect(result).toBe(expected);
  });
});
