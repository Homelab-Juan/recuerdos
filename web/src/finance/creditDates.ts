/**
 * Billing-calendar mirror (M11). Pure calendar-date arithmetic on
 * YYYY-MM-DD strings via UTC date components: no local-timezone or
 * DST shift can move a closing/payment date. The Go server is
 * authoritative; this mirror powers previews (next close/payment)
 * and must agree with EffectiveCloseForMonth / ScheduledPaymentDate
 * in server/internal/finance/credit_calendar.go.
 */

interface YMD {
  y: number;
  m: number; // 1-12
  d: number;
}

function parse(s: string): YMD {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

function fmt({ y, m, d }: YMD): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function toUTC({ y, m, d }: YMD): Date {
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUTC(t: Date): YMD {
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function daysInMonth(y: number, m: number): number {
  // Day 0 of next month (UTC) is this month's final day.
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Nominal close: configured day clamped to the month's final day. */
export function nominalClose(y: number, m: number, closingDay: number): string {
  return fmt({ y, m, d: Math.min(closingDay, daysInMonth(y, m)) });
}

/** Next-Monday rule: Saturday +2, Sunday +1, weekdays unchanged. */
export function adjustCloseWeekend(date: string): string {
  const t = toUTC(parse(date));
  const wd = t.getUTCDay(); // 0 Sun .. 6 Sat
  if (wd === 6) t.setUTCDate(t.getUTCDate() + 2);
  else if (wd === 0) t.setUTCDate(t.getUTCDate() + 1);
  return fmt(fromUTC(t));
}

export function effectiveCloseForMonth(y: number, m: number, closingDay: number): string {
  return adjustCloseWeekend(nominalClose(y, m, closingDay));
}

/** First effective close strictly after `after` (YYYY-MM-DD). */
export function nextEffectiveCloseAfter(after: string, closingDay: number): string {
  let { y, m } = parse(after);
  // Start in the previous month so a close that rolled across the
  // month boundary is never skipped.
  if (m === 1) {
    y -= 1;
    m = 12;
  } else {
    m -= 1;
  }
  for (let i = 0; i < 36; i++) {
    const eff = effectiveCloseForMonth(y, m, closingDay);
    if (eff > after) return eff;
    if (m === 12) {
      y += 1;
      m = 1;
    } else {
      m += 1;
    }
  }
  throw new Error('no closing date found');
}

/** First effective close on or after `from` (YYYY-MM-DD). */
export function nextEffectiveCloseOnOrAfter(from: string, closingDay: number): string {
  const prev = addCalendarDays(from, -1);
  return nextEffectiveCloseAfter(prev, closingDay);
}

/** Effective close + delay calendar days (no weekend adjustment). */
export function scheduledPaymentDate(effectiveClose: string, delayDays: number): string {
  return addCalendarDays(effectiveClose, delayDays);
}

export function addCalendarDays(date: string, days: number): string {
  const t = toUTC(parse(date));
  t.setUTCDate(t.getUTCDate() + days);
  return fmt(fromUTC(t));
}
