import { ensureDayKey, parseDayKey, toDayKey } from "../shared/dateUtils";

export function addDays(dayKey: string, days: number): string {
  const date = parseDayKey(dayKey);
  date.setUTCDate(date.getUTCDate() + days);
  return toDayKey(date);
}

export function dayDiff(fromDayKey: string, toDayKeyValue: string): number {
  const from = parseDayKey(fromDayKey).getTime();
  const to = parseDayKey(toDayKeyValue).getTime();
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
