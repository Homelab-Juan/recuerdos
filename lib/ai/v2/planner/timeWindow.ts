/**
 * Time-window parsing for the deterministic planner.
 *
 * The planner needs a concrete date range before it can build SQL, and the
 * user says "this week" / "last month" / "in September". This resolves those
 * to a half-open `[from, to)` range in `YYYY-MM-DD`, plus the matching
 * previous window so a delta can be computed.
 *
 * Pure and clock-injected so it is testable without mocking Date globally.
 *
 * `DateRange.label` is deliberately *not* display copy. `resolveFollowUp`
 * composes it back into a question the planner re-parses, so it has to stay a
 * stable English match token. `rangeText()` is the display projection of that
 * same token, and it is what every title, summary and insight should use.
 */
import { t } from '@/i18n';

export type DateRange = {
  /** Inclusive, `YYYY-MM-DD`. */
  from: string;
  /** Exclusive, `YYYY-MM-DD`. */
  to: string;
  /** Short label for UI, e.g. "this week". A match token — see `rangeText`. */
  label: string;
  /** Coarse grain, used to pick a chart shape and SQL grouping. */
  grain: 'day' | 'week' | 'month';
};

export type RangeIntent =
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'week'; offsetWeeks: number }
  | { kind: 'month'; offsetMonths: number }
  | { kind: 'quarter'; offsetQuarters: number }
  | { kind: 'year'; offsetYears: number }
  | { kind: 'lastNDays'; days: number }
  | { kind: 'all' };

// ── Date helpers (UTC; dayKey strings are the app's canonical date form) ──────

function toDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  const targetDay = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  // Clamp to the last day of the target month (e.g. Jan 31 + 1 month).
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(targetDay, lastDay));
  return next;
}

/** Monday-based start of week, matching the app's calendar conventions. */
function startOfWeek(date: Date): Date {
  const day = startOfUtcDay(date);
  const weekday = day.getUTCDay(); // 0 = Sunday
  const delta = weekday === 0 ? -6 : 1 - weekday;
  return addDays(day, delta);
}

function startOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function startOfQuarter(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1));
}

function startOfYear(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
}

// ── Intent parsing ────────────────────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30,
};

/**
 * Classify a time expression from free text. Returns `null` when no temporal
 * signal is present, which lets the caller fall back to "all time".
 *
 * Order matters: more specific phrases are tested before the generic ones, so
 * "last 7 days" is not swallowed by "days".
 */
export function parseRangeIntent(text: string): RangeIntent | null {
  const normalized = text.toLowerCase().trim();

  if (/\b(today|hoy|this\s?day)\b/.test(normalized)) return { kind: 'today' };
  if (/\b(yesterday|ayer)\b/.test(normalized)) return { kind: 'yesterday' };

  // "last N days" / "past N days" / "ultimos N dias" / "N days"
  const nDays = /\b(?:last|past|previous|ultimos?|ultimas?|en los?)?\s*(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty)\s*(?:dias?|days?)\b/.exec(
    normalized,
  );
  if (nDays) {
    const raw = nDays[1];
    const days = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (days && days > 0 && days <= 365) return { kind: 'lastNDays', days };
  }

  if (/\b(all\s+time|everything|ever|hist[oó]rico|desde\s+siempre|todo)\b/.test(normalized)) {
    return { kind: 'all' };
  }

  if (/\b(this|last|past|previous|este|esta|ultimo|ultima|pasado)\s*(week|semana)\b/.test(normalized)) {
    return { kind: 'week', offsetWeeks: /\b(this|este|esta)\b/.test(normalized) ? 0 : -1 };
  }
  if (/\b(this|last|past|previous|este|esta|ultimo|ultima|pasado)\s*(month|mes)\b/.test(normalized)) {
    return { kind: 'month', offsetMonths: /\b(this|este|esta)\b/.test(normalized) ? 0 : -1 };
  }
  if (/\b(this|last|past|previous|este|este|ultimo|ultima|pasado)\s*(quarter|trimestre)\b/.test(normalized)) {
    return { kind: 'quarter', offsetQuarters: /\b(this|este|esta)\b/.test(normalized) ? 0 : -1 };
  }
  if (/\b(this|last|past|previous|este|esta|ultimo|ultima|pasado)\s*(year|ano|año)\b/.test(normalized)) {
    return { kind: 'year', offsetYears: /\b(this|este|esta)\b/.test(normalized) ? 0 : -1 };
  }

  // Bare "week" / "month" with no qualifier means the current one.
  if (/\b(week|semana)\b/.test(normalized)) return { kind: 'week', offsetWeeks: 0 };
  if (/\b(month|mes)\b/.test(normalized)) return { kind: 'month', offsetMonths: 0 };
  if (/\b(year|ano|año)\b/.test(normalized)) return { kind: 'year', offsetYears: 0 };

  return null;
}

// ── Intent → range ────────────────────────────────────────────────────────────

const MIN_RANGE = '1970-01-01';

/** Resolve an intent against `now` into a concrete range. */
export function resolveRange(intent: RangeIntent | null, now: Date = new Date()): DateRange {
  const today = startOfUtcDay(now);

  switch (intent?.kind) {
    case 'today':
      return { from: toDayKey(today), to: toDayKey(addDays(today, 1)), label: 'today', grain: 'day' };

    case 'yesterday': {
      const start = addDays(today, -1);
      return { from: toDayKey(start), to: toDayKey(today), label: 'yesterday', grain: 'day' };
    }

    case 'week': {
      const thisWeek = startOfWeek(today);
      const start = addDays(thisWeek, intent.offsetWeeks * 7);
      return {
        from: toDayKey(start),
        to: toDayKey(addDays(start, 7)),
        label: intent.offsetWeeks === 0 ? 'this week' : 'last week',
        grain: 'day',
      };
    }

    case 'month': {
      const thisMonth = startOfMonth(today);
      const start = addMonths(thisMonth, intent.offsetMonths);
      return {
        from: toDayKey(start),
        to: toDayKey(addMonths(start, 1)),
        label: intent.offsetMonths === 0 ? 'this month' : 'last month',
        grain: 'day',
      };
    }

    case 'quarter': {
      const thisQuarter = startOfQuarter(today);
      const start = addMonths(thisQuarter, intent.offsetQuarters * 3);
      return {
        from: toDayKey(start),
        to: toDayKey(addMonths(start, 3)),
        label: intent.offsetQuarters === 0 ? 'this quarter' : 'last quarter',
        grain: 'month',
      };
    }

    case 'year': {
      const thisYear = startOfYear(today);
      const start = addMonths(thisYear, intent.offsetYears * 12);
      return {
        from: toDayKey(start),
        to: toDayKey(addMonths(start, 12)),
        label: intent.offsetYears === 0 ? 'this year' : 'last year',
        grain: 'month',
      };
    }

    case 'lastNDays': {
      const start = addDays(today, -(intent.days - 1));
      return {
        from: toDayKey(start),
        to: toDayKey(addDays(today, 1)),
        label: `last ${intent.days} days`,
        grain: 'day',
      };
    }

    default:
      return { from: MIN_RANGE, to: toDayKey(addDays(today, 1)), label: 'all time', grain: 'month' };
  }
}

/**
 * The immediately-preceding window of equal length, for delta comparison.
 * Returns `null` when the current range is unbounded on the left, where a
 * "vs previous period" comparison would be meaningless.
 */
export function previousRange(range: DateRange): DateRange | null {
  if (range.from <= MIN_RANGE) return null;
  const from = new Date(`${range.from}T00:00:00Z`);
  const to = new Date(`${range.to}T00:00:00Z`);
  const spanDays = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (spanDays <= 0) return null;
  const prevTo = from;
  const prevFrom = addDays(from, -spanDays);
  return {
    from: toDayKey(prevFrom),
    to: toDayKey(prevTo),
    label: 'previous period',
    grain: range.grain,
  };
}

// ── Display projection ────────────────────────────────────────────────────────

const RANGE_LABEL_KEYS: Record<string, string> = {
  today: 'ai_gen.range.today',
  yesterday: 'ai_gen.range.yesterday',
  'this week': 'ai_gen.range.this_week',
  'last week': 'ai_gen.range.last_week',
  'this month': 'ai_gen.range.this_month',
  'last month': 'ai_gen.range.last_month',
  'this quarter': 'ai_gen.range.this_quarter',
  'last quarter': 'ai_gen.range.last_quarter',
  'this year': 'ai_gen.range.this_year',
  'last year': 'ai_gen.range.last_year',
  'all time': 'ai_gen.range.all_time',
  'previous period': 'ai_gen.range.previous_period',
};

const LAST_N_DAYS_LABEL = /^last (\d+) days$/;

/**
 * The localized form of `DateRange.label`, for anything the user reads.
 *
 * An unrecognised token is returned verbatim rather than swallowed: a new
 * window kind shows up in the UI as itself instead of vanishing into a key
 * path, and the caller still sees a non-empty string.
 */
export function rangeText(range: DateRange): string {
  const key = RANGE_LABEL_KEYS[range.label];
  if (key) return t(key);
  const days = LAST_N_DAYS_LABEL.exec(range.label);
  if (days) return t('ai_gen.range.last_n_days', { days: days[1] });
  return range.label;
}
