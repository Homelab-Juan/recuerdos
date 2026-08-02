// ── Recurring helpers (shared by the auto-recurring cron) ─────────────────

export function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function resolveDayOfMonth(dayOfMonth: number, year: number, month: number): number {
  if (dayOfMonth === 0) return getLastDayOfMonth(year, month);
  return Math.min(dayOfMonth, getLastDayOfMonth(year, month));
}
