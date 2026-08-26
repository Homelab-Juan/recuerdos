// ─── Date utilities ───────────────────────────────────────────────────────────

function pad(n: number): string { return String(n).padStart(2, '0'); }

/** Converts a Date to a canonical "YYYY-MM-DD" day key. */
export function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Returns the canonical day key for today. */
export function getTodayKey(): string {
  return toDayKey(new Date());
}

/** Converts a "YYYY-MM-DD" day key back to a Date at noon (avoids midnight DST shifts). */
export function dayKeyToDate(dayKey: string): Date {
  return new Date(dayKey + 'T12:00:00');
}

/**
 * Formats a day key as a short locale-aware date string (e.g. "05/03/2026" in es-ES).
 * Uses the system locale so it respects regional settings automatically.
 */
export function formatDisplayDate(dayKey: string, locale?: string): string {
  try {
    const date = dayKeyToDate(dayKey);
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  } catch {
    return dayKey;
  }
}

/** Converts JS weekday (0=Sun) to Monday-based index (0=Mon). */
function jsToMonday(jsDay: number): number { return (jsDay + 6) % 7; }

/**
 * Returns the next business day (weekday) on or after `date`.
 * Saturday → Monday (+2), Sunday → Monday (+1); weekdays are unchanged.
 */
export function nextBusinessDay(date: Date): Date {
  const dow = date.getDay();
  if (dow === 6) return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 2);
  if (dow === 0) return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Returns the previous business day (weekday) on or before `date`.
 * Saturday → Friday (−1), Sunday → Friday (−2); weekdays are unchanged.
 */
export function previousBusinessDay(date: Date): Date {
  const dow = date.getDay();
  if (dow === 6) return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  if (dow === 0)   return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 2);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Returns the number of whole days between two day keys (toDayKey − fromDayKey). */
export function dayDiff(fromDayKey: string, toDayKey: string): number {
  const from = dayKeyToDate(fromDayKey).getTime();
  const to = dayKeyToDate(toDayKey).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}
