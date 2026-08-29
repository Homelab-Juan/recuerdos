import { nextBusinessDay, previousBusinessDay } from '@/shared/utils/dateUtils';

export type RecurrenceTimingInput = {
  frequency: string;
  dayOfMonth?: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
  /** Creation timestamp (ms). Used as the anchor fallback for `intervalMonths`. */
  createdAt?: number;
  /** How a due date on a weekend is handled: "next" (forward) or "previous" (backward). */
  weekendRule?: 'none' | 'next' | 'previous';
};

type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function clampDay(day: number, daysInMonth: number): number {
  if (day === 0) return daysInMonth;
  return Math.max(1, Math.min(day, daysInMonth));
}

function gcd(a: number, b: number): number {
  while (b) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

/**
 * Resolve the anchor month (1-12) for an `intervalMonths` recurring.
 *
 * The recurrence fires on `{anchor, anchor+interval, anchor+2*interval, …}`
 * mod 12, so picking the anchor month fixes the yearly set of months. The
 * resolution order is: explicit `monthOfYear` (user's choice) → month of
 * `createdAt` (legacy rows) → current month.
 */
export function resolveIntervalAnchorMonth(
  monthOfYear?: number,
  createdAt?: number,
  now: Date = new Date(),
): number {
  if (monthOfYear && monthOfYear >= 1 && monthOfYear <= 12) return monthOfYear;
  if (createdAt) return new Date(createdAt).getMonth() + 1;
  return now.getMonth() + 1;
}

/**
 * The stable set of months (1-12) within a year that an `intervalMonths`
 * recurring fires, for a given anchor month and interval.
 *
 * Returns `null` when the interval does not divide 12 evenly (e.g. 5, 7, 11):
 * in that case there is no fixed yearly month set — the occurrence month rolls
 * forward each cycle, so callers should show concrete dates instead.
 */
export function activeMonthSetForInterval(anchorMonth: number, interval: number): number[] | null {
  if (!Number.isFinite(interval) || interval < 1) return null;
  if (12 % interval !== 0) return null;
  const distinctCount = 12 / gcd(12, interval);
  const set: number[] = [];
  for (let i = 0; i < distinctCount; i++) {
    const month = ((anchorMonth - 1) + i * interval) % 12; // 0-based
    set.push(month + 1);
  }
  return set.sort((a, b) => a - b);
}

/**
 * Compute the next occurrence date of a recurring payment, strictly after
 * "any time today" (a due-today payment rolls to its next scheduled cycle).
 *
 * NOTE: `intervalMonths`/`intervalYears` iterate candidate months/years by
 * stepping `interval`. `intervalMonths` anchors to `monthOfYear ?? createdAt`
 * month (see `resolveIntervalAnchorMonth`) so the fired months are stable and
 * independent of today; the loop is terminated by comparing the candidate
 * year/month against the *current* period, not a captured absolute month index,
 * so it always terminates. This class of bug previously froze the Recurrentes
 * screen (and the planning tab) on the first day where an intervalMonths
 * recurring's day <= today.
 */
export function nextOccurrenceForRecurring(recurring: RecurrenceTimingInput, now: Date = new Date()): Date {
  const next = computeNextOccurrence(recurring, now);
  const rule = recurring.weekendRule;
  if (rule === 'next') return nextBusinessDay(next);
  if (rule === 'previous') return previousBusinessDay(next);
  return next;
}

function computeNextOccurrence(recurring: RecurrenceTimingInput, now: Date): Date {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const freq = recurring.frequency;
  const dayOfMonth = recurring.dayOfMonth ?? 1;

  // Manual items have no calendar occurrence. The pending-payments flow uses
  // the local listUpcoming adapter to offer an on-demand dispatch instead.
  if (freq === 'manual') return now;

  if (freq === 'daily') {
    return new Date(year, month, today + 1);
  }

  if (freq === 'weekly') {
    const targetDay = recurring.dayOfWeek as DayOfWeek;
    const currentDay = now.getDay() as DayOfWeek;
    let daysUntil = (targetDay - currentDay + 7) % 7;
    if (daysUntil <= 0) daysUntil += 7;
    return new Date(year, month, today + daysUntil);
  }

  if (freq === 'semiMonthly') {
    const days = recurring.daysOfMonth ?? [1, 15];
    for (const d of days) {
      if (d > today) return new Date(year, month, d);
    }
    const nextMonthFirstDay = days[0] ?? 1;
    return new Date(year, month + 1, nextMonthFirstDay);
  }

  if (freq === 'monthly') {
    const day = dayOfMonth;
    if (day === 0) {
      const lastDay = new Date(year, month + 1, 0).getDate();
      if (today <= lastDay) return new Date(year, month, lastDay);
      return new Date(year, month + 1, lastDay);
    }
    if (day > today) return new Date(year, month, day);
    return new Date(year, month + 1, day);
  }

  if (freq === 'intervalMonths') {
    const interval = recurring.interval ?? 1;
    const day = dayOfMonth;
    const anchorMonth = resolveIntervalAnchorMonth(recurring.monthOfYear, recurring.createdAt, now);
    const baseYear = recurring.createdAt ? new Date(recurring.createdAt).getFullYear() : year;
    const absAnchor = baseYear * 12 + (anchorMonth - 1);
    const currentMonthIndex = year * 12 + month;

    let k = Math.max(0, Math.ceil((currentMonthIndex - absAnchor) / interval));
    while (true) {
      const candidateMonthIndex = absAnchor + k * interval;
      const cy = Math.floor(candidateMonthIndex / 12);
      const cm = candidateMonthIndex % 12;

      const daysInThisMonth = new Date(cy, cm + 1, 0).getDate();
      const targetDay = clampDay(day, daysInThisMonth);

      const isAfterToday = cy > year || (cy === year && (cm > month || (cm === month && targetDay > today)));
      if (isAfterToday) return new Date(cy, cm, targetDay);
      k++;
    }
  }

  if (freq === 'yearly') {
    const targetMonth = (recurring.monthOfYear as number) - 1;
    const day = dayOfMonth;
    if (targetMonth > month) {
      return new Date(year, targetMonth, clampDay(day, new Date(year, targetMonth + 1, 0).getDate()));
    }
    if (targetMonth === month) {
      const d = clampDay(day, new Date(year, targetMonth + 1, 0).getDate());
      if (d > today) return new Date(year, targetMonth, d);
    }
    return new Date(year + 1, targetMonth, clampDay(day, new Date(year + 1, targetMonth + 1, 0).getDate()));
  }

  if (freq === 'intervalYears') {
    const interval = recurring.interval ?? 1;
    const targetMonth = (recurring.monthOfYear as number) - 1;
    const day = dayOfMonth;
    let y = year;
    while (true) {
      const targetDay = clampDay(day, new Date(y, targetMonth + 1, 0).getDate());
      const isAfterToday =
        y > year ||
        (y === year && (targetMonth > month || (targetMonth === month && targetDay >= today)));
      if (isAfterToday) return new Date(y, targetMonth, targetDay);
      y += interval;
    }
  }

  return new Date(year, month + 1, dayOfMonth);
}

/**
 * Compute the next `count` occurrence dates of a recurring payment, in
 * chronological order. Used to preview upcoming dates in the recurring form.
 */
export function nextOccurrencesForRecurring(
  recurring: RecurrenceTimingInput,
  count = 4,
  now: Date = new Date(),
): Date[] {
  const dates: Date[] = [];
  let cursor = now;
  for (let i = 0; i < count; i++) {
    const next = nextOccurrenceForRecurring(recurring, cursor);
    dates.push(next);
    // Advance to the start of the *next day* so strictly-inclusive cadences
    // (e.g. intervalYears' targetDay >= today) don't repeat the same date.
    cursor = new Date(next.getFullYear(), next.getMonth(), next.getDate() + 1);
  }
  return dates;
}

/**
 * Compute the next installment date of a loan (day-of-month based).
 */
export function nextOccurrenceForLoan(paymentDay: number, now: Date = new Date()): Date {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const day = clampDay(paymentDay, daysInMonth);

  if (day > today) return new Date(year, month, day);
  return new Date(year, month + 1, day);
}
