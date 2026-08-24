export function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function validateDayKey(dayKey: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error("Fecha invalida");
  }
}

export function dayKeyToUtcMs(dayKey: string): number {
  return dayKeyToDate(dayKey).getTime();
}

export function dayKeyToDate(dayKey: string): Date {
  validateDayKey(dayKey);
  const [year, month, day] = dayKey.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (toDayKey(date) !== dayKey) {
    throw new Error("Fecha invalida");
  }
  return date;
}

export function parseDayKey(dayKey: string): Date {
  return dayKeyToDate(dayKey);
}

export function toDayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function ensureDayKey(dayKey: string): string {
  dayKeyToDate(dayKey);
  return dayKey;
}

export function addDays(dayKey: string, days: number): string {
  const date = parseDayKey(dayKey);
  date.setUTCDate(date.getUTCDate() + days);
  return toDayKey(date);
}

export function dayDiff(fromDayKey: string, toDayKey: string): number {
  const from = parseDayKey(fromDayKey).getTime();
  const to = parseDayKey(toDayKey).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

export function getMonthBounds(dayKey: string): { monthStartDayKey: string; monthEndDayKey: string; daysInMonth: number; daysPassed: number } {
  const date = parseDayKey(dayKey);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const daysPassed = Math.max(1, Math.min(daysInMonth, date.getUTCDate()));

  const monthStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const monthEnd = new Date(Date.UTC(year, month, daysInMonth, 0, 0, 0, 0));

  return {
    monthStartDayKey: toDayKey(monthStart),
    monthEndDayKey: toDayKey(monthEnd),
    daysInMonth,
    daysPassed,
  };
}

export function isValidDayKey(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  try {
    return ensureDayKey(dayKey) === dayKey;
  } catch {
    return false;
  }
}

export function mergeOccurredAtWithDayKey(occurredAt: number, dayKey: string): number {
  const base = parseDayKey(dayKey);
  const source = new Date(occurredAt);
  if (Number.isNaN(base.getTime()) || Number.isNaN(source.getTime())) {
    return occurredAt;
  }
  base.setUTCHours(
    source.getUTCHours(),
    source.getUTCMinutes(),
    source.getUTCSeconds(),
    source.getUTCMilliseconds(),
  );
  return base.getTime();
}

export function getWeekStartDayKey(dayKey: string): string {
  const date = parseDayKey(dayKey);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  return addDays(dayKey, -mondayOffset);
}

/**
 * Returns the next business day (weekday) on or after `date`.
 * Uses UTC fields to stay consistent with `toDayKey`. Saturday → Monday (+2),
 * Sunday → Monday (+1); weekdays are unchanged.
 */
export function nextBusinessDay(date: Date): Date {
  const dow = date.getUTCDay();
  if (dow === 6) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 2));
  if (dow === 0) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Returns the previous business day (weekday) on or before `date`.
 * Uses UTC fields to stay consistent with `toDayKey`. Saturday → Friday (−1),
 * Sunday → Friday (−2); weekdays are unchanged.
 */
export function previousBusinessDay(date: Date): Date {
  const dow = date.getUTCDay();
  if (dow === 6) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 1));
  if (dow === 0) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 2));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
