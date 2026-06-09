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
export function formatDisplayDate(dayKey: string): string {
  try {
    const date = dayKeyToDate(dayKey);
    return new Intl.DateTimeFormat(undefined, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  } catch {
    return dayKey;
  }
}

/** Formats a day key as a long Spanish date (e.g. "lunes, 5 de enero"). */
export function formatDayKeyLong(dayKey: string): string {
  return dayKeyToDate(dayKey).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

/** Converts JS weekday (0=Sun) to Monday-based index (0=Mon). */
function jsToMonday(jsDay: number): number { return (jsDay + 6) % 7; }

/**
 * Returns the 7 calendar dates (Mon→Sun) for a given week.
 * weekOffset=0 → current week, -1 → last week, etc.
 */
export function getWeekDays(weekOffset: number): Date[] {
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - jsToMonday(today.getDay()) + weekOffset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}
