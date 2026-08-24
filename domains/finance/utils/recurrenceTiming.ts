export type RecurrenceTimingInput = {
  frequency: string;
  dayOfMonth?: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
};

type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function clampDay(day: number, daysInMonth: number): number {
  return Math.max(1, Math.min(day, daysInMonth));
}

/**
 * Compute the next occurrence date of a recurring payment, strictly after
 * "any time today" (a due-today payment rolls to its next scheduled cycle).
 *
 * NOTE: `intervalMonths`/`intervalYears` iterate candidate months/years by
 * stepping `interval` from the current period. The loop MUST be terminated by
 * comparing the candidate year/month against the *relative* current period, not
 * against a captured absolute month index — otherwise once the candidate wraps
 * across a year boundary (e.g. passing day 24 of Aug with interval 6) the guard
 * never fires again and the loop runs forever. This class of bug froze the
 * Recurrentes screen (and the planning tab) on the first day where an
 * intervalMonths recurring's day <= today.
 */
export function nextOccurrenceForRecurring(recurring: RecurrenceTimingInput, now: Date = new Date()): Date {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const freq = recurring.frequency;
  const dayOfMonth = recurring.dayOfMonth ?? 1;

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
    let m = month;
    let y = year;
    while (true) {
      const daysInThisMonth = new Date(y, m + 1, 0).getDate();
      const targetDay = clampDay(day, daysInThisMonth);
      const isAfterToday = y > year || (y === year && (m > month || (m === month && targetDay > today)));
      if (isAfterToday) return new Date(y, m, targetDay);
      m += interval;
      while (m >= 12) {
        y++;
        m -= 12;
      }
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
