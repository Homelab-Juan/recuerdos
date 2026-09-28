/**
 * Extra deterministic intents — a wider answer surface on top of the built-in
 * table in `deterministic.ts`.
 *
 * The shape is that file's `IntentDefinition`, re-declared locally so both
 * tables can move independently: the caller concatenates `EXTRA_INTENTS` after
 * the built-ins and the planner's strictly-greater weight comparison picks the
 * winner. The formatting helpers are duplicated for the same reason — they are
 * pure, and importing them would couple two tables edited by different hands.
 *
 * Every `build` returns SQL that satisfies `guardReadQuery` (allowlisted tables,
 * a `user_id` predicate, no comments) and every `buildSpec` is total: normal
 * rows, no rows and null-heavy rows all produce a schema-valid ViewSpec.
 *
 * User-facing prose goes through `t('ai_gen.…')`, same as the built-in table.
 * Formatted figures stay formatted at the call site — `fmtCurrency` and friends
 * read the locale off `PlanContext` and are passed in as `{var}`.
 */
import { t } from '@/i18n';
import type { Block, ViewSpec } from '../viewSpec';
import { parseViewSpec } from '../viewSpec';
import type { QueryResultRow } from '../sql/execute';
import type { PlanContext } from './deterministic';
import { previousRange, rangeText, type DateRange } from './timeWindow';

// ── Types ─────────────────────────────────────────────────────────────────────

export type ExtraIntent = {
  kind: string;
  /** Positive score contribution when the pattern matches. */
  weight: number;
  match: RegExp;
  needsRange: boolean;
  build: (ctx: PlanContext, range: DateRange) => { sql: string; title: string };
  buildSpec: (rows: QueryResultRow[], ctx: PlanContext, range: DateRange) => ViewSpec;
};

// ── Helpers (pure, local) ─────────────────────────────────────────────────────

/**
 * The executor's default row cap is `DEFAULT_LIMIT` (200), so a longer chart
 * would be drawn from silently truncated rows.
 */
const MAX_CHART_POINTS = 200;
const MAX_TABLE_ROWS = 30;
const MAX_LIST_ITEMS = 30;

/** Day buckets stop being a useful grain past this many rows. */
const DAILY_BUCKET_LIMIT = 120;

function fmtNumber(value: number, locale = 'es-ES'): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function fmtCurrency(value: number, locale = 'es-ES', currency = 'EUR'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function fmtPercent(value: number, locale = 'es-ES'): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)}%`;
}

function fmtMinutes(seconds: number, locale = 'es-ES'): string {
  return `${fmtNumber(seconds / 60, locale)} min`;
}

/** Coerces anything to a finite number; the spec schema rejects NaN and Infinity. */
function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/** Lower-cases only the first letter: prose after a label reads mid-sentence. */
function sentenceCase(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * The SQL emits these sentinels and the JS compares against them, so they are
 * match tokens rather than display copy: only the presentation is localized.
 */
const NO_STORE = 'No store';
const UNCATEGORISED = 'Uncategorised';

function storeLabel(value: unknown): string {
  const text = toText(value);
  return !text || text === NO_STORE ? t('ai_gen.common.no_store') : text;
}

function categoryLabel(value: unknown): string {
  const text = toText(value);
  return !text || text === UNCATEGORISED ? t('ai_gen.common.uncategorised') : text;
}

/**
 * `t()` has no plural support and the two locales disagree on the singular in
 * every language that inflects, so a `key_one` sibling is the whole mechanism.
 * The count arrives pre-formatted so a `_one` sibling can still interpolate it.
 */
function tCount(
  key: string,
  count: number,
  vars: Record<string, string | number>,
  locale?: string,
): string {
  return t(count === 1 ? `${key}_one` : key, { ...vars, count: fmtNumber(count, locale) });
}

/** Percentage change, or `undefined` when the baseline is unusable. */
function deltaPct(current: number, previous: number | null): number | undefined {
  if (previous === null) return undefined;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return undefined;
  if (Math.abs(previous) < 1e-9) return undefined;
  const value = ((current - previous) / Math.abs(previous)) * 100;
  return Number.isFinite(value) ? value : undefined;
}

/** Share of `part` in `whole`, or `undefined` when the share has no meaning. */
function sharePct(part: number, whole: number): number | undefined {
  if (!Number.isFinite(part) || !Number.isFinite(whole)) return undefined;
  if (Math.abs(whole) < 1e-9) return undefined;
  const value = (part / Math.abs(whole)) * 100;
  return Number.isFinite(value) ? value : undefined;
}

function sum(values: number[]): number {
  let total = 0;
  for (const value of values) {
    if (Number.isFinite(value)) total += value;
  }
  return Number.isFinite(total) ? total : 0;
}

function blockId(kind: string, suffix?: string): string {
  return suffix ? `${kind}-${suffix}` : kind;
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

function spec(title: string, blocks: Block[], extra?: Partial<ViewSpec>): ViewSpec {
  const candidate = {
    id: extra?.id ?? `view-${Math.abs(hashString(title)).toString(36)}`,
    title,
    summary: extra?.summary,
    sql: extra?.sql,
    blocks,
    partial: extra?.partial,
  };
  // Same guarantee as the built-in planner: a builder bug surfaces as a
  // validation error here rather than as a crash inside the renderer.
  const parsed = parseViewSpec(candidate);
  if (parsed.ok) return parsed.spec;
  throw new Error(`Planner produced an invalid spec: ${parsed.issues.join('; ')}`);
}

function emptySpec(title: string, text: string, partial = false): ViewSpec {
  return spec(title, [{ id: blockId('empty'), type: 'text', text }], {
    summary: t('ai_gen.common.nothing_yet'),
    partial,
  });
}

function shareOrDash(part: number, whole: number, locale?: string): string {
  const share = sharePct(part, whole);
  return share === undefined ? '—' : fmtPercent(share, locale);
}

// ── Day keys (the app's canonical `YYYY-MM-DD` form) ──────────────────────────

function dayKeyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDaysToKey(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return key;
  date.setUTCDate(date.getUTCDate() + days);
  return dayKeyOf(date);
}

/** Whole days in the half-open range; 0 when the range is empty or inverted. */
function spanDays(range: DateRange): number {
  const from = new Date(`${range.from}T00:00:00Z`).getTime();
  const to = new Date(`${range.to}T00:00:00Z`).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** Day indexes, in the order `Date.getUTCDay()` numbers them. */
const WEEKDAY_KEYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

function weekdayName(index: number): string {
  const key = WEEKDAY_KEYS[index];
  return key ? t(`ai_gen.weekday.${key}`) : '';
}

function weekdayOf(key: string): number {
  const date = new Date(`${key}T00:00:00Z`);
  const day = date.getUTCDay();
  return Number.isFinite(day) ? day : 0;
}

/** Whole months between two day keys, matching the goal-pace rounding in the app. */
function monthsBetweenKeys(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  if (![fy, fm, ty, tm].every((part) => Number.isFinite(part))) return 0;
  const monthDiff = ty * 12 + (tm - 1) - (fy * 12 + (fm - 1));
  const fromDay = Number(from.slice(8, 10));
  const toDay = Number(to.slice(8, 10));
  return monthDiff + (toDay >= fromDay ? 0 : -1);
}

function shortDay(key: string): string {
  return toText(key).slice(5);
}

const hourLabel = (hour: number): string => `${String(Math.min(23, Math.max(0, hour))).padStart(2, '0')}:00`;

// ── SQL window helpers ────────────────────────────────────────────────────────

const win = (from: string, to: string): string => `day_key >= '${from}' AND day_key < '${to}'`;

/** Bound as text like the built-in planner does; the guard only reads the predicate. */
const uid = (ctx: PlanContext): string => `'${ctx.userId}'`;

/**
 * A wide window would return more day rows than the executor hands back, so it
 * falls back to month buckets.
 */
function dayOrMonthBucket(range: DateRange): { expr: string; monthly: boolean } {
  return spanDays(range) > DAILY_BUCKET_LIMIT
    ? { expr: 'substr(t.day_key, 1, 7)', monthly: true }
    : { expr: 't.day_key', monthly: false };
}

function bucketSize(range: DateRange): number {
  return spanDays(range) > DAILY_BUCKET_LIMIT ? 7 : 1;
}

// ── Health measurement vocabulary ─────────────────────────────────────────────

type MeasurementField = {
  key: string;
  /** Full SQL expression; only code-controlled paths ever reach a query. */
  expr: string;
  /**
   * Key under `ai_gen.measurement`, not the label itself: the table is built at
   * module load, so resolving `t()` here would freeze the locale.
   */
  labelKey: string;
  unit: string;
  lowerIsBetter: boolean;
  patterns: RegExp[];
};

function flatField(
  field: string,
  labelKey: string,
  unit: string,
  lowerIsBetter: boolean,
  patterns: RegExp[],
): MeasurementField {
  return {
    key: field,
    expr: `json_extract(e.data, '$.${field}')`,
    labelKey,
    unit,
    lowerIsBetter,
    patterns,
  };
}

function nestedField(
  key: string,
  payloadPath: string,
  labelKey: string,
  unit: string,
  lowerIsBetter: boolean,
  patterns: RegExp[],
): MeasurementField {
  return {
    key,
    expr: `COALESCE(json_extract(e.data, '$.payload.values.${payloadPath}'), json_extract(e.data, '$.payload.${payloadPath}'))`,
    labelKey,
    unit,
    lowerIsBetter,
    patterns,
  };
}

function measurementLabel(field: MeasurementField): string {
  return t(`ai_gen.measurement.${field.labelKey}`);
}

/**
 * Mirrors the field vocabulary `domains/health/trends.ts` projects: flat
 * measurement keys sit at the root of `data`, clinical ones under
 * `payload.values`.
 */
const MEASUREMENT_FIELDS: MeasurementField[] = [
  nestedField('blood_pressure.systolic', 'systolic', 'systolic', 'mmHg', true, [
    /\bsist[oó]lic\b/i,
    /\bblood pressure\b/i,
    /\bpresi[oó]n arterial\b/i,
    /\btensi[oó]n\b/i,
  ]),
  nestedField('blood_pressure.diastolic', 'diastolic', 'diastolic', 'mmHg', true, [
    /\bdiast[oó]lic\b/i,
  ]),
  nestedField('glucose', 'value', 'glucose', 'mg/dL', true, [
    /\bglucose\b/i,
    /\bglucosa\b/i,
    /\bblood sugar\b/i,
    /\baz[uú]car\b/i,
  ]),
  flatField('body_fat', 'body_fat', '%', true, [/\bbody ?fat\b/i, /\bgrasa corporal\b/i, /\bpanera\b/i]),
  flatField('waist', 'waist', 'cm', true, [/\bwaist\b/i, /\bcintura\b/i]),
  flatField('hips', 'hips', 'cm', true, [/\bhips?\b/i, /\bcadera\b/i]),
  flatField('chest', 'chest', 'cm', false, [/\bchest\b/i, /\bpecho\b/i]),
  flatField('arms', 'arms', 'cm', false, [/\barms?\b/i, /\bbrazos?\b/i]),
  flatField('thighs', 'thighs', 'cm', false, [/\bthighs?\b/i, /\bmuslos?\b/i]),
  flatField('calves', 'calves', 'cm', false, [/\bcalves?\b/i, /\bpantorrillas?\b/i]),
  flatField('neck', 'neck', 'cm', false, [/\bneck\b/i, /\bcuello\b/i]),
];

const DEFAULT_MEASUREMENT = MEASUREMENT_FIELDS[0];
const MEASUREMENT_BY_KEY = new Map(MEASUREMENT_FIELDS.map((field) => [field.key, field]));

function resolveMeasurementField(question: string): MeasurementField {
  for (const field of MEASUREMENT_FIELDS) {
    if (field.patterns.some((pattern) => pattern.test(question))) return field;
  }
  return DEFAULT_MEASUREMENT;
}

// ── 1 · Spending against the previous period ──────────────────────────────────

const spendComparisonTitle = (range: DateRange): string =>
  t('ai_gen.spendComparison.title', { range: rangeText(range) });

function spendComparisonSql(ctx: PlanContext, range: DateRange): string {
  const previous = previousRange(range);
  const prevFrom = previous?.from ?? range.from;
  const size = bucketSize(range);
  // Buckets are positions inside a window, so each period is anchored at its own
  // start for day N to line up across the two series.
  return `SELECT CAST((julianday(t.day_key) - julianday(
         CASE WHEN t.day_key >= '${range.from}' THEN '${range.from}' ELSE '${prevFrom}' END
       )) / ${size} AS INTEGER) AS bucket,
       COALESCE(SUM(CASE WHEN t.day_key >= '${range.from}' THEN ABS(t.amount) ELSE 0 END), 0) AS currentValue,
       COALESCE(SUM(CASE WHEN t.day_key < '${range.from}' THEN ABS(t.amount) ELSE 0 END), 0) AS previousValue,
       COALESCE(SUM(CASE WHEN t.day_key >= '${range.from}' THEN 1 ELSE 0 END), 0) AS currentCount,
       CASE WHEN '${prevFrom}' < '${range.from}' THEN 1 ELSE 0 END AS hasPrevious
FROM finance_transactions t
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND t.day_key >= '${prevFrom}' AND t.day_key < '${range.to}'
GROUP BY bucket
ORDER BY bucket`;
}

function spendComparisonSpec(rows: QueryResultRow[], ctx: PlanContext, range: DateRange): ViewSpec {
  const title = spendComparisonTitle(range);
  const label = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.spendComparison.empty', { range: label }), true);
  }

  const current = sum(rows.map((row) => toNumber(row.currentValue)));
  const previous = sum(rows.map((row) => toNumber(row.previousValue)));
  const count = sum(rows.map((row) => toNumber(row.currentCount)));
  const hasPrevious = rows.some((row) => toNumber(row.hasPrevious) === 1);
  const difference = current - previous;
  const size = bucketSize(range);
  const labels = rows.map((row) => addDaysToKey(range.from, toNumber(row.bucket) * size));
  const previousLabel = t('ai_gen.common.stat_previous');

  const blocks: Block[] = [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.spendComparison.kpi_label', { range: label }),
      value: current,
      display: fmtCurrency(current, ctx.locale),
      delta: hasPrevious ? deltaPct(current, previous) : undefined,
      deltaPositiveIsGood: false,
      hint: count > 0
        ? tCount('ai_gen.common.transactions', count, { count: fmtNumber(count, ctx.locale) }, ctx.locale)
        : undefined,
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: label, value: current, display: fmtCurrency(current, ctx.locale) },
        { label: previousLabel, value: previous, display: fmtCurrency(previous, ctx.locale) },
        {
          label: t('ai_gen.spendComparison.stat_difference'),
          value: difference,
          display: `${difference > 0 ? '+' : ''}${fmtCurrency(difference, ctx.locale)}`,
        },
      ],
    },
  ];

  if (rows.length > 1) {
    blocks.push({
      id: blockId('chart'),
      type: 'bar',
      title: t(size === 1 ? 'ai_gen.spendComparison.chart_title_day' : 'ai_gen.spendComparison.chart_title_week'),
      series: [
        {
          label: label,
          values: rows.map((row) => toNumber(row.currentValue)),
          categories: labels.map(shortDay),
          unit: 'EUR',
        },
        {
          label: previousLabel,
          values: rows.map((row) => toNumber(row.previousValue)),
          categories: labels.map(shortDay),
          unit: 'EUR',
        },
      ],
      format: 'currency',
      height: 210,
    });
  }

  // Which weekday the change lands on, accumulated from the per-bucket deltas.
  const byWeekday = new Map<number, number>();
  rows.forEach((row, index) => {
    const delta = toNumber(row.currentValue) - toNumber(row.previousValue);
    const day = weekdayOf(labels[index]);
    byWeekday.set(day, (byWeekday.get(day) ?? 0) + delta);
  });
  const top = [...byWeekday.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];

  blocks.push({
    id: blockId('insight'),
    type: 'insight',
    insight: hasPrevious
      ? {
          tone: difference > 0 ? 'warning' : difference < 0 ? 'positive' : 'neutral',
          text:
            difference === 0
              ? t('ai_gen.spendComparison.insight_unchanged', { amount: fmtCurrency(current, ctx.locale) })
              : t('ai_gen.spendComparison.insight_change', {
                  direction: t(
                    difference > 0 ? 'ai_gen.spendComparison.direction_up' : 'ai_gen.spendComparison.direction_down',
                  ),
                  amount: fmtCurrency(Math.abs(difference), ctx.locale),
                  movement: t(
                    difference > 0
                      ? 'ai_gen.spendComparison.movement_increase'
                      : 'ai_gen.spendComparison.movement_decrease',
                  ),
                  weekday: weekdayName(top[0]),
                  weekdayAmount: fmtCurrency(top[1], ctx.locale),
                }),
        }
      : {
          tone: 'neutral',
          text: t('ai_gen.spendComparison.insight_no_previous'),
        },
  });

  return spec(title, blocks, {
    summary: hasPrevious
      ? t('ai_gen.spendComparison.summary', {
          total: fmtCurrency(current, ctx.locale),
          range: label,
          direction: t(
            difference > 0 ? 'ai_gen.spendComparison.direction_up' : 'ai_gen.spendComparison.direction_down',
          ),
          amount: fmtCurrency(Math.abs(difference), ctx.locale),
        })
      : t('ai_gen.spendComparison.summary_plain', {
          total: fmtCurrency(current, ctx.locale),
          range: label,
        }),
  });
}

const spendComparison: ExtraIntent = {
  // 10: the wording asks for a period-over-period answer, which the 6-weight
  // total cannot give. The lookahead hands superlatives back to
  // `largestExpenses` (8) and dimension words to the narrower cuts, so being
  // above them costs nothing.
  kind: 'spendComparison',
  weight: 10,
  match: /^(?!.*\b(categor\w*|stores?|tiendas?|hora\w*|hours?|biggest|largest|top|mayor\w*|peores|worst)\b).*\b(compar\w*|comparaci[oó]n|than last|vs\.?\s*last|diferencia|previous (?:period|month|week|year)|mes anterior|periodo anterior)\b/i,
  needsRange: true,
  build: (ctx, range) => ({ sql: spendComparisonSql(ctx, range), title: spendComparisonTitle(range) }),
  buildSpec: spendComparisonSpec,
};

// ── 2 · Cumulative spending ───────────────────────────────────────────────────

const spendCumulativeTitle = (range: DateRange): string =>
  t('ai_gen.spendCumulative.title', { range: rangeText(range) });

function spendCumulativeSql(ctx: PlanContext, range: DateRange): string {
  const bucket = dayOrMonthBucket(range);
  return `SELECT ${bucket.expr} AS bucket,
       COALESCE(SUM(ABS(t.amount)), 0) AS total,
       COUNT(*) AS count
FROM finance_transactions t
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND ${win(range.from, range.to)}
GROUP BY bucket
ORDER BY bucket`;
}

function spendCumulativeSpec(rows: QueryResultRow[], ctx: PlanContext, range: DateRange): ViewSpec {
  const title = spendCumulativeTitle(range);
  const label = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.spendCumulative.empty', { range: label }), true);
  }

  const totals = rows.map((row) => toNumber(row.total));
  const total = sum(totals);
  const labels = rows.map((row) => toText(row.bucket));
  const monthly = spanDays(range) > DAILY_BUCKET_LIMIT;
  let running = 0;
  const cumulative = totals.map((value) => {
    running += value;
    return running;
  });
  const perPeriod = rows.length > 0 ? total / rows.length : 0;

  // The bucket at which the halfway mark was crossed: the one fact a running
  // total makes visible that a plain total cannot.
  let halfwayLabel = labels[0] ?? range.from;
  for (let index = 0; index < cumulative.length; index += 1) {
    if (cumulative[index] >= total / 2) {
      halfwayLabel = labels[index];
      break;
    }
  }

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.spendCumulative.kpi_label', { range: label }),
      value: total,
      display: fmtCurrency(total, ctx.locale),
      hint: t(monthly ? 'ai_gen.spendCumulative.hint_months' : 'ai_gen.spendCumulative.hint_days', {
        count: fmtNumber(rows.length, ctx.locale),
      }),
    },
    {
      id: blockId('chart'),
      type: 'line',
      title: t(monthly ? 'ai_gen.spendCumulative.chart_title_month' : 'ai_gen.spendCumulative.chart_title_day'),
      series: [
        {
          label: t('ai_gen.spendCumulative.series'),
          values: cumulative.slice(-MAX_CHART_POINTS),
          categories: labels.slice(-MAX_CHART_POINTS),
          unit: 'EUR',
        },
      ],
      format: 'currency',
      height: 210,
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.common.stat_total'), value: total, display: fmtCurrency(total, ctx.locale) },
        {
          label: t(monthly ? 'ai_gen.spendCumulative.stat_avg_month' : 'ai_gen.spendCumulative.stat_avg_day'),
          value: perPeriod,
          display: fmtCurrency(perPeriod, ctx.locale),
        },
        { label: t('ai_gen.spendCumulative.stat_first'), value: 0, display: labels[0] ?? range.from },
        { label: t('ai_gen.spendCumulative.stat_last'), value: 0, display: labels[labels.length - 1] ?? range.to },
      ],
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: 'neutral',
        text: t('ai_gen.spendCumulative.insight', {
          range: label,
          half: fmtCurrency(total / 2, ctx.locale),
          when: halfwayLabel,
        }),
      },
    },
  ], {
    summary: t('ai_gen.spendCumulative.summary', {
      total: fmtCurrency(total, ctx.locale),
      range: label,
    }),
  });
}

const spendCumulative: ExtraIntent = {
  // 7: "in total" is more deliberate than "how much did I spend" (6) but says
  // nothing about the shape of the spend, so it stays below the 8+ intents that
  // describe one.
  kind: 'spendCumulative',
  weight: 7,
  match: /\b(in total|altogether|all in all|sum of all|cumulative|acumulad\w*|total gastado|gasto total|en total|total acumulado)\b/i,
  needsRange: true,
  build: (ctx, range) => ({ sql: spendCumulativeSql(ctx, range), title: spendCumulativeTitle(range) }),
  buildSpec: spendCumulativeSpec,
};

// ── 3 · Spending by store ─────────────────────────────────────────────────────

const spendByStoreTitle = (range: DateRange): string =>
  t('ai_gen.spendByStore.title', { range: rangeText(range) });

function spendByStoreSql(ctx: PlanContext, range: DateRange): string {
  // `store_id` is text but `finance_stores.id` is an integer rowid, and the app
  // keys a store by its Convex id. `COALESCE(convex_id, id)` mirrors the
  // `convexId ?? String(id)` convention in storeRepository, which also keeps the
  // join working for a store that has not round-tripped through sync yet.
  return `SELECT COALESCE(s.name, 'No store') AS store,
       COALESCE(SUM(ABS(t.amount)), 0) AS total,
       COUNT(*) AS count,
       COUNT(DISTINCT t.day_key) AS days
FROM finance_transactions t
LEFT JOIN finance_stores s
  ON s.user_id = t.user_id AND COALESCE(s.convex_id, CAST(s.id AS TEXT)) = t.store_id
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND ${win(range.from, range.to)}
GROUP BY store
ORDER BY total DESC`;
}

function spendByStoreSpec(rows: QueryResultRow[], ctx: PlanContext, range: DateRange): ViewSpec {
  const title = spendByStoreTitle(range);
  const label = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.spendByStore.empty', { range: label }));
  }

  const values = rows.map((row) => toNumber(row.total));
  const total = sum(values);
  const unattributed = sum(
    rows.filter((row) => toText(row.store) === NO_STORE).map((row) => toNumber(row.total)),
  );
  const blocks: Block[] = [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.spendByStore.kpi_label', { range: label }),
      value: total,
      display: fmtCurrency(total, ctx.locale),
      hint: t('ai_gen.spendByStore.hint_stores', { count: fmtNumber(rows.length, ctx.locale) }),
    },
  ];

  if (rows.length > 1) {
    blocks.push({
      id: blockId('donut'),
      type: 'donut',
      title: t('ai_gen.common.where_it_went'),
      series: [
        {
          label: t('ai_gen.spendByStore.series'),
          values,
          categories: rows.map((row) => storeLabel(row.store).slice(0, 40)),
          unit: 'EUR',
        },
      ],
      format: 'currency',
      height: 220,
    });
  }

  blocks.push({
    id: blockId('table'),
    type: 'table',
    title: t('ai_gen.common.breakdown'),
    columns: [
      { key: 'store', header: t('ai_gen.spendByStore.header_store') },
      { key: 'total', header: t('ai_gen.common.header_spent'), numeric: true },
      { key: 'share', header: t('ai_gen.common.header_share'), numeric: true },
      { key: 'visits', header: t('ai_gen.spendByStore.header_visits'), numeric: true },
      { key: 'average', header: t('ai_gen.spendByStore.header_per_visit'), numeric: true },
    ],
    rows: rows.slice(0, MAX_TABLE_ROWS).map((row) => {
      const spent = toNumber(row.total);
      const count = toNumber(row.count);
      return {
        store: storeLabel(row.store),
        total: fmtCurrency(spent, ctx.locale),
        share: shareOrDash(spent, total, ctx.locale),
        visits: fmtNumber(count, ctx.locale),
        average: count > 0 ? fmtCurrency(spent / count, ctx.locale) : '—',
      };
    }),
  });

  blocks.push({
    id: blockId('insight'),
    type: 'insight',
    insight: {
      tone: unattributed > 0 ? 'warning' : 'positive',
      text:
        unattributed > 0
          ? t('ai_gen.spendByStore.insight_unattributed', {
              amount: fmtCurrency(unattributed, ctx.locale),
              range: label,
              share: shareOrDash(unattributed, total, ctx.locale),
            })
          : t('ai_gen.spendByStore.insight_attributed', { range: label }),
    },
  });

  return spec(title, blocks, {
    summary: t('ai_gen.spendByStore.summary', {
      count: fmtNumber(rows.length, ctx.locale),
      total: fmtCurrency(total, ctx.locale),
    }),
  });
}

const spendByStore: ExtraIntent = {
  // 9: naming the store is a constraint the 6-weight total ignores, and it is a
  // cut of the same ledger as `spendByCategory` (10), which keeps anything
  // phrased as a category breakdown.
  kind: 'spendByStore',
  weight: 9,
  match: /\b(stores?|tiendas?|supermarkets?|supermercados?|comercios?|where i (?:shop|bought|buy)|d[oó]nde (?:compro|compr[eé]|gast[oé]))\b/i,
  needsRange: true,
  build: (ctx, range) => ({ sql: spendByStoreSql(ctx, range), title: spendByStoreTitle(range) }),
  buildSpec: spendByStoreSpec,
};

// ── 4 · Spending by hour of day ───────────────────────────────────────────────

const spendByHourTitle = (range: DateRange): string =>
  t('ai_gen.spendByHour.title', { range: rangeText(range) });

function spendByHourSql(ctx: PlanContext, range: DateRange): string {
  // `transaction_time` is `HH:mm` text. GLOB keeps malformed values out instead
  // of letting CAST fold them onto hour 0.
  return `SELECT CAST(substr(t.transaction_time, 1, 2) AS INTEGER) AS hour,
       COALESCE(SUM(ABS(t.amount)), 0) AS total,
       COUNT(*) AS count,
       (SELECT COUNT(*) FROM finance_transactions t3
         WHERE t3.user_id = ${uid(ctx)} AND t3.kind = 'expense'
           AND t3.day_key >= '${range.from}' AND t3.day_key < '${range.to}') AS allCount
FROM finance_transactions t
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND t.day_key >= '${range.from}' AND t.day_key < '${range.to}'
  AND t.transaction_time GLOB '[0-9][0-9]:[0-9][0-9]'
GROUP BY hour
ORDER BY hour`;
}
function spendByHourSpec(rows: QueryResultRow[], ctx: PlanContext, range: DateRange): ViewSpec {
  const title = spendByHourTitle(range);
  const label = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.spendByHour.empty', { range: label }), true);
  }

  const values = rows.map((row) => toNumber(row.total));
  const total = sum(values);
  const hours = rows.map((row) => toNumber(row.hour));
  const peakIndex = values.indexOf(Math.max(...values));
  const peakValue = values[peakIndex] ?? 0;
  const peakHour = hours[peakIndex] ?? 0;
  const allCount = toNumber(rows[0].allCount);
  const timedCount = sum(rows.map((row) => toNumber(row.count)));
  const untimed = Math.max(0, allCount - timedCount);

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.spendByHour.kpi_label', { range: label }),
      value: total,
      display: fmtCurrency(total, ctx.locale),
      hint: t('ai_gen.spendByHour.kpi_hint', { share: shareOrDash(timedCount, allCount, ctx.locale) }),
    },
    {
      id: blockId('chart'),
      type: 'bar',
      title: t('ai_gen.spendByHour.chart_title'),
      series: [
        {
          label: t('ai_gen.spendByHour.series'),
          values,
          categories: hours.map(hourLabel),
          unit: 'EUR',
        },
      ],
      format: 'currency',
      height: 200,
    },
    {
      id: blockId('table'),
      type: 'table',
      title: t('ai_gen.spendByHour.table_title'),
      columns: [
        { key: 'hour', header: t('ai_gen.spendByHour.header_hour') },
        { key: 'total', header: t('ai_gen.common.header_spent'), numeric: true },
        { key: 'count', header: t('ai_gen.spendByHour.header_purchases'), numeric: true },
        { key: 'average', header: t('ai_gen.spendByHour.header_average'), numeric: true },
      ],
      rows: rows.slice(0, MAX_TABLE_ROWS).map((row, index) => {
        const spent = toNumber(row.total);
        const count = toNumber(row.count);
        return {
          hour: hourLabel(hours[index] ?? 0),
          total: fmtCurrency(spent, ctx.locale),
          count: fmtNumber(count, ctx.locale),
          average: count > 0 ? fmtCurrency(spent / count, ctx.locale) : '—',
        };
      }),
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: untimed > 0 ? 'neutral' : 'positive',
        text:
          untimed > 0
            ? t('ai_gen.spendByHour.insight_untimed', {
                hour: hourLabel(peakHour),
                amount: fmtCurrency(peakValue, ctx.locale),
                untimed: fmtNumber(untimed, ctx.locale),
                range: label,
              })
            : t('ai_gen.spendByHour.insight_all_timed', {
                hour: hourLabel(peakHour),
                amount: fmtCurrency(peakValue, ctx.locale),
              }),
      },
    },
  ], {
    summary: t('ai_gen.spendByHour.summary', {
      hour: hourLabel(peakHour),
      total: fmtCurrency(total, ctx.locale),
    }),
  });
}

const spendByHour: ExtraIntent = {
  // 9: a time-of-day cut is exactly as specific as the store cut, so it sits
  // with it — above the 6-weight total, and the word "hours" never competes
  // with a workout duration question in the built-in table.
  kind: 'spendByHour',
  weight: 9,
  match: /\b(hour|hourly|hours|hora|horas|por hora|time of day|hora del d[ií]a|franja horaria)\b/i,
  needsRange: true,
  build: (ctx, range) => ({ sql: spendByHourSql(ctx, range), title: spendByHourTitle(range) }),
  buildSpec: spendByHourSpec,
};

// ── 5 · Average daily spend ───────────────────────────────────────────────────

const averageDailyTitle = (range: DateRange): string =>
  t('ai_gen.averageDailySpend.title', { range: rangeText(range) });

function averageDailySql(ctx: PlanContext, range: DateRange): string {
  return `SELECT COALESCE(SUM(ABS(t.amount)), 0) AS total,
       COUNT(*) AS count,
       COUNT(DISTINCT t.day_key) AS activeDays,
       CAST(julianday('${range.to}') - julianday('${range.from}') AS INTEGER) AS spanDays
FROM finance_transactions t
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND t.day_key >= '${range.from}' AND t.day_key < '${range.to}'`;
}

function averageDailySpec(rows: QueryResultRow[], ctx: PlanContext, range: DateRange): ViewSpec {
  const title = averageDailyTitle(range);
  const label = rangeText(range);
  const row = rows[0] ?? {};
  const total = toNumber(row.total);
  const count = toNumber(row.count);
  const activeDays = toNumber(row.activeDays);
  const span = Math.max(0, Math.round(toNumber(row.spanDays)));

  if (count === 0) {
    return emptySpec(title, t('ai_gen.averageDailySpend.empty', { range: label }));
  }

  const perActiveDay = activeDays > 0 ? total / activeDays : 0;
  const perCalendarDay = span > 0 ? total / span : 0;
  const idleDays = Math.max(0, span - activeDays);

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.averageDailySpend.kpi_label', { range: label }),
      value: perActiveDay,
      display: fmtCurrency(perActiveDay, ctx.locale),
      hint: t('ai_gen.averageDailySpend.kpi_hint', {
        active: fmtNumber(activeDays, ctx.locale),
        span: fmtNumber(span, ctx.locale),
      }),
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.averageDailySpend.stat_per_active'), value: perActiveDay, display: fmtCurrency(perActiveDay, ctx.locale) },
        { label: t('ai_gen.averageDailySpend.stat_per_calendar'), value: perCalendarDay, display: fmtCurrency(perCalendarDay, ctx.locale) },
        { label: t('ai_gen.common.stat_active_days'), value: activeDays, display: fmtNumber(activeDays, ctx.locale) },
        { label: t('ai_gen.common.stat_total'), value: total, display: fmtCurrency(total, ctx.locale) },
      ],
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: span > 0 && idleDays > span / 2 ? 'warning' : 'neutral',
        text:
          idleDays > 0
            ? t('ai_gen.averageDailySpend.insight_concentrated', {
                idle: fmtNumber(idleDays, ctx.locale),
                span: fmtNumber(span, ctx.locale),
                calendar: fmtCurrency(perCalendarDay, ctx.locale),
                active: fmtCurrency(perActiveDay, ctx.locale),
              })
            : t('ai_gen.averageDailySpend.insight_even', { amount: fmtCurrency(perCalendarDay, ctx.locale) }),
      },
    },
  ], {
    summary: t('ai_gen.averageDailySpend.summary', {
      amount: fmtCurrency(perActiveDay, ctx.locale),
      range: label,
    }),
  });
}

const averageDailySpend: ExtraIntent = {
  // 10: "average per day" is a precise question the 6-weight total answers
  // badly, and it takes the "por día" wording away from `spendTrend` (9) because
  // a mean is what that phrasing asks for. The lookahead hands trend and chart
  // wording back, and keeps weight, steps and clinical values with their own
  // intents.
  kind: 'averageDailySpend',
  weight: 10,
  match: /^(?!.*\b(weight|peso|weigh|steps|pasos|calories|calor[ií]as|heart|frecuencia|presi[oó]n|tensi[oó]n|glucose|glucosa|trend|tendenc|evoluci|gr[aá]fic|chart|over time)\b).*\b(average|avg|mean|per day|promedio|media|por d[ií]a)\b/i,
  needsRange: true,
  build: (ctx, range) => ({ sql: averageDailySql(ctx, range), title: averageDailyTitle(range) }),
  buildSpec: averageDailySpec,
};

// ── 6 · Loan / mortgage status ────────────────────────────────────────────────

function loanStatusSql(ctx: PlanContext): string {
  const today = dayKeyOf(ctx.now);
  // `total_paid` and `original_principal` are only populated for imported
  // loans, so the fallback mirrors dashboardRepository. Rate periods key on the
  // loan's Convex id, with the local id as the pre-sync value.
  return `SELECT l.name AS name,
       COALESCE(l.remaining_principal, 0) AS remainingPrincipal,
       COALESCE(l.total_paid, 0) AS totalPaid,
       COALESCE(l.original_principal, COALESCE(l.remaining_principal, 0) + COALESCE(l.total_paid, 0), 0) AS originalPrincipal,
       COALESCE(l.current_installment, 0) AS installment,
       COALESCE(l.payment_day, 0) AS paymentDay,
       COALESCE(l.rate_type, '') AS rateType,
       COALESCE(l.term_months, 0) AS termMonths,
       COALESCE(l.installments_already_paid, 0) AS installmentsPaid,
       COALESCE(l.start_date, '') AS startDate,
       l.completed_at AS completedAt,
       (SELECT p.rate FROM finance_loan_rate_periods p
         WHERE p.user_id = l.user_id
           AND p.loan_id = COALESCE(l.convex_id, CAST(l.id AS TEXT))
           AND p.start_date <= '${today}'
         ORDER BY p.start_date DESC, p.created_at DESC LIMIT 1) AS currentRate
FROM finance_loans l
WHERE l.user_id = ${uid(ctx)}
ORDER BY remainingPrincipal DESC`;
}

function loanStatusSpec(rows: QueryResultRow[], ctx: PlanContext): ViewSpec {
  const title = t('ai_gen.loanStatus.title');
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.loanStatus.empty'));
  }

  const open = rows.filter((row) => row.completedAt === null || row.completedAt === undefined);
  const totalRemaining = sum(rows.map((row) => toNumber(row.remainingPrincipal)));
  const totalPaid = sum(rows.map((row) => toNumber(row.totalPaid)));
  const monthlyInstallment = sum(open.map((row) => toNumber(row.installment)));
  const variable = rows.filter((row) => toText(row.rateType).toLowerCase().includes('variable'));
  const monthsLeft = monthlyInstallment > 0 ? totalRemaining / monthlyInstallment : 0;
  const count = fmtNumber(rows.length, ctx.locale);

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.loanStatus.kpi_label'),
      value: totalRemaining,
      display: fmtCurrency(totalRemaining, ctx.locale),
      hint: tCount('ai_gen.loanStatus.kpi_hint', rows.length, { count }, ctx.locale),
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.loanStatus.stat_remaining'), value: totalRemaining, display: fmtCurrency(totalRemaining, ctx.locale) },
        { label: t('ai_gen.loanStatus.stat_paid'), value: totalPaid, display: fmtCurrency(totalPaid, ctx.locale) },
        { label: t('ai_gen.loanStatus.stat_monthly'), value: monthlyInstallment, display: fmtCurrency(monthlyInstallment, ctx.locale) },
        { label: t('ai_gen.loanStatus.stat_months_left'), value: monthsLeft, display: fmtNumber(monthsLeft, ctx.locale) },
      ],
    },
    {
      id: blockId('list'),
      type: 'list',
      title: t('ai_gen.loanStatus.list_title'),
      items: rows.slice(0, MAX_LIST_ITEMS).map((row) => {
        const remaining = toNumber(row.remainingPrincipal);
        const rate = toNumber(row.currentRate);
        const paidShare = sharePct(
          toNumber(row.originalPrincipal) - remaining,
          toNumber(row.originalPrincipal),
        );
        const subtitle = [
          toText(row.rateType) || t('ai_gen.loanStatus.rate_fallback'),
          rate > 0 ? t('ai_gen.loanStatus.subtitle_rate', { rate: fmtNumber(rate, ctx.locale) }) : null,
          paidShare === undefined
            ? null
            : t('ai_gen.loanStatus.subtitle_paid', { share: fmtPercent(paidShare, ctx.locale) }),
          t('ai_gen.loanStatus.subtitle_next', {
            amount: fmtCurrency(toNumber(row.installment), ctx.locale),
            day: fmtNumber(toNumber(row.paymentDay), ctx.locale),
          }),
        ]
          .filter((part): part is string => Boolean(part))
          .join(' · ');
        return {
          title: toText(row.name) || t('ai_gen.common.loan_name'),
          subtitle,
          value: fmtCurrency(remaining, ctx.locale),
          tone: remaining > 0 ? ('danger' as const) : ('positive' as const),
        };
      }),
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: totalRemaining > 0 ? 'warning' : 'positive',
        text:
          monthlyInstallment > 0
            ? t('ai_gen.loanStatus.insight_with_installment', {
                monthly: fmtCurrency(monthlyInstallment, ctx.locale),
                remaining: fmtCurrency(totalRemaining, ctx.locale),
                months: fmtNumber(monthsLeft, ctx.locale),
                note:
                  variable.length > 0
                    ? t('ai_gen.loanStatus.note_variable', {
                        count: fmtNumber(variable.length, ctx.locale),
                      })
                    : '',
              })
            : tCount('ai_gen.loanStatus.insight_no_installment', rows.length, { count }, ctx.locale),
      },
    },
  ], {
    summary: t('ai_gen.loanStatus.summary', {
      remaining: fmtCurrency(totalRemaining, ctx.locale),
      count,
    }),
  });
}

const loanStatus: ExtraIntent = {
  // 10: nothing in the built-in table reads loans, and the wording is
  // unambiguous, so it can sit alongside the other 10s without a lookahead.
  kind: 'loanStatus',
  weight: 10,
  match: /\b(loans?|mortgages?|hipotecas?|pr[eé]stamos?|cuotas?|installments?|amortization|amortizaci[oó]n|remaining principal|deuda)\b/i,
  needsRange: false,
  build: (ctx) => ({ sql: loanStatusSql(ctx), title: t('ai_gen.loanStatus.title') }),
  buildSpec: loanStatusSpec,
};

// ── 7 · Health measurement trend ──────────────────────────────────────────────

function healthMeasurementTrendSql(
  ctx: PlanContext,
  range: DateRange,
  field: MeasurementField,
): string {
  return `SELECT '${field.key}' AS field,
       e.day_key AS bucket,
       CAST(${field.expr} AS REAL) AS value
FROM health_events e
JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = ${uid(ctx)} AND t.type = 'measurement'
  AND e.day_key >= '${range.from}' AND e.day_key < '${range.to}'
  AND ${field.expr} IS NOT NULL
GROUP BY e.day_key
ORDER BY e.day_key`;
}

function healthMeasurementTrendSpec(
  rows: QueryResultRow[],
  ctx: PlanContext,
  range: DateRange,
): ViewSpec {
  const field = MEASUREMENT_BY_KEY.get(toText(rows[0]?.field)) ?? DEFAULT_MEASUREMENT;
  const label = measurementLabel(field);
  const title = `${label} · ${rangeText(range)}`;
  const window = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(
      title,
      t('ai_gen.measurement.empty', { field: sentenceCase(label), range: window }),
      true,
    );
  }

  const values = rows.map((row) => toNumber(row.value));
  const first = values[0];
  const last = values[values.length - 1];
  const change = last - first;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const unit = field.unit;
  const steady = Math.abs(change) < 1e-6;

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.measurement.kpi_label', { field: sentenceCase(label) }),
      value: last,
      display: `${fmtNumber(last, ctx.locale)} ${unit}`.trim(),
      delta: first !== last ? deltaPct(last, first) : undefined,
      deltaPositiveIsGood: !field.lowerIsBetter,
      hint: t('ai_gen.measurement.kpi_hint', { count: fmtNumber(rows.length, ctx.locale) }),
    },
    {
      id: blockId('chart'),
      type: 'line',
      title: t('ai_gen.measurement.chart_title', { field: label, range: window }),
      series: [
        {
          label,
          values: values.slice(-MAX_CHART_POINTS),
          categories: rows.map((row) => shortDay(toText(row.bucket))).slice(-MAX_CHART_POINTS),
          unit,
        },
      ],
      format: 'number',
      height: 200,
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: steady ? 'neutral' : change < 0 ? 'positive' : 'warning',
        text: steady
          ? t('ai_gen.measurement.insight_steady', {
              field: label,
              last: fmtNumber(last, ctx.locale),
              unit,
              range: window,
              low: fmtNumber(low, ctx.locale),
              high: fmtNumber(high, ctx.locale),
            })
          : t('ai_gen.measurement.insight_change', {
              field: label,
              direction: t(change < 0 ? 'ai_gen.measurement.direction_down' : 'ai_gen.measurement.direction_up'),
              amount: fmtNumber(Math.abs(change), ctx.locale),
              unit,
              range: window,
              first: fmtNumber(first, ctx.locale),
              last: fmtNumber(last, ctx.locale),
              low: fmtNumber(low, ctx.locale),
              high: fmtNumber(high, ctx.locale),
            }),
      },
    },
  ], {
    summary: t('ai_gen.measurement.summary', {
      field: label,
      last: fmtNumber(last, ctx.locale),
      unit,
    }),
  });
}

const healthMeasurementTrend: ExtraIntent = {
  // 10: naming a measurement is far more specific than the 7-weight health
  // summary, and this matcher lists the fields instead of the word "health", so
  // the summary keeps its own questions rather than losing to a tie.
  kind: 'healthMeasurementTrend',
  weight: 10,
  match: /\b(measurements?|body ?fat|grasa corporal|waist|cintura|hips|cadera|chest|pecho|arms?|brazos?|thighs?|muslos?|calves?|pantorrillas?|neck|cuello|blood pressure|presi[oó]n arterial|tensi[oó]n|sist[oó]lic|diast[oó]lic|glucose|glucosa|blood sugar|az[uú]car)\b/i,
  needsRange: true,
  build: (ctx, range) => {
    const field = resolveMeasurementField(ctx.question);
    return {
      sql: healthMeasurementTrendSql(ctx, range, field),
      title: `${measurementLabel(field)} · ${rangeText(range)}`,
    };
  },
  buildSpec: healthMeasurementTrendSpec,
};

// ── 8 · Workout personal bests ────────────────────────────────────────────────

function workoutPersonalBestsSql(ctx: PlanContext, range: DateRange): string {
  return `WITH in_range AS (
  SELECT day_key, name, duration_seconds
  FROM fitness_workouts
  WHERE user_id = ${uid(ctx)} AND day_key >= '${range.from}' AND day_key < '${range.to}'
),
weeks AS (
  SELECT strftime('%Y-%W', day_key) AS week, COUNT(*) AS sessions FROM in_range GROUP BY week
),
days AS (
  SELECT day_key, COUNT(*) AS sessions, COALESCE(SUM(duration_seconds), 0) AS seconds
  FROM in_range GROUP BY day_key
)
SELECT
  (SELECT COUNT(*) FROM in_range) AS sessions,
  (SELECT COUNT(*) FROM days) AS activeDays,
  (SELECT COALESCE(SUM(seconds), 0) FROM days) AS totalSeconds,
  (SELECT COALESCE(MAX(duration_seconds), 0) FROM in_range) AS longestSeconds,
  (SELECT day_key FROM in_range ORDER BY duration_seconds DESC, day_key ASC LIMIT 1) AS longestDay,
  (SELECT name FROM in_range ORDER BY duration_seconds DESC, day_key ASC LIMIT 1) AS longestName,
  (SELECT COALESCE(MAX(sessions), 0) FROM weeks) AS bestWeekSessions,
  (SELECT week FROM weeks ORDER BY sessions DESC, week ASC LIMIT 1) AS bestWeek,
  (SELECT day_key FROM days ORDER BY sessions DESC, day_key ASC LIMIT 1) AS busiestDay,
  (SELECT sessions FROM days ORDER BY sessions DESC, day_key ASC LIMIT 1) AS busiestDaySessions`;
}

function workoutPersonalBestsSpec(
  rows: QueryResultRow[],
  ctx: PlanContext,
  range: DateRange,
): ViewSpec {
  const label = rangeText(range);
  const title = t('ai_gen.workoutPersonalBests.title', { range: label });
  const row = rows[0] ?? {};
  const sessions = toNumber(row.sessions);
  if (sessions === 0) {
    return emptySpec(title, t('ai_gen.workoutPersonalBests.empty', { range: label }), true);
  }

  const activeDays = toNumber(row.activeDays);
  const longest = toNumber(row.longestSeconds);
  const longestDay = toText(row.longestDay);
  const longestName = toText(row.longestName);
  const bestWeek = toNumber(row.bestWeekSessions);
  const busiestDay = toText(row.busiestDay);
  const busiestSessions = toNumber(row.busiestDaySessions);
  const bestWeekLabel = toText(row.bestWeek);
  const unit = t(busiestSessions === 1 ? 'ai_gen.common.session' : 'ai_gen.common.sessions');

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.workoutPersonalBests.kpi_label', { range: label }),
      value: longest / 60,
      display: fmtMinutes(longest, ctx.locale),
      hint: longestName ? `${longestName} · ${longestDay}` : undefined,
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.common.stat_sessions'), value: sessions, display: fmtNumber(sessions, ctx.locale) },
        { label: t('ai_gen.common.stat_active_days'), value: activeDays, display: fmtNumber(activeDays, ctx.locale) },
        {
          label: t('ai_gen.workoutPersonalBests.stat_best_week'),
          value: bestWeek,
          display: t('ai_gen.workoutPersonalBests.stat_best_week_value', {
            count: fmtNumber(bestWeek, ctx.locale),
          }),
        },
        {
          label: t('ai_gen.workoutPersonalBests.stat_busiest_day'),
          value: busiestSessions,
          display: t('ai_gen.workoutPersonalBests.stat_busiest_value', {
            count: fmtNumber(busiestSessions, ctx.locale),
            unit,
          }),
        },
      ],
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: 'neutral',
        text: longestName
          ? t('ai_gen.workoutPersonalBests.insight_record', {
              name: longestName,
              day: longestDay,
              duration: fmtMinutes(longest, ctx.locale),
              busiestDay,
              busiest: fmtNumber(busiestSessions, ctx.locale),
              unit,
              note: bestWeekLabel
                ? t('ai_gen.workoutPersonalBests.note_best_week', {
                    week: bestWeekLabel,
                    count: fmtNumber(bestWeek, ctx.locale),
                  })
                : '',
            })
          : t('ai_gen.workoutPersonalBests.insight_busiest', {
              range: label,
              busiestDay,
              busiest: fmtNumber(busiestSessions, ctx.locale),
              unit,
            }),
      },
    },
    {
      id: blockId('drill'),
      type: 'text',
      text: t('ai_gen.workoutPersonalBests.drill'),
    },
  ], {
    summary: t('ai_gen.workoutPersonalBests.summary', { duration: fmtMinutes(longest, ctx.locale), range: label }),
  });
}

const workoutPersonalBests: ExtraIntent = {
  // 10: a record question is strictly more specific than "how many workouts" (8),
  // which it therefore outranks rather than competing with.
  kind: 'workoutPersonalBests',
  weight: 10,
  match: /\b(personal bests?|personal records?|\bpbs?\b|best (?:time|session|streak|week|day)|r[eé]cords?|mejores marcas|m[aá]s (?:largo|activo|r[aá]pido))\b/i,
  needsRange: true,
  build: (ctx, range) => ({
    sql: workoutPersonalBestsSql(ctx, range),
    title: t('ai_gen.workoutPersonalBests.title', { range: rangeText(range) }),
  }),
  buildSpec: workoutPersonalBestsSpec,
};

// ── 9 · Planned vs actual workouts ────────────────────────────────────────────

function plannedVsActualSql(ctx: PlanContext, range: DateRange): string {
  return `WITH by_week AS (
  SELECT strftime('%Y-%W', day_key) AS week, 1 AS planned, 0 AS actual
  FROM fitness_calendar_assignments
  WHERE user_id = ${uid(ctx)} AND day_key >= '${range.from}' AND day_key < '${range.to}'
  UNION ALL
  SELECT strftime('%Y-%W', day_key) AS week, 0 AS planned, 1 AS actual
  FROM fitness_workouts
  WHERE user_id = ${uid(ctx)} AND day_key >= '${range.from}' AND day_key < '${range.to}'
)
SELECT week, SUM(planned) AS planned, SUM(actual) AS actual
FROM by_week
GROUP BY week
ORDER BY week`;
}

function plannedVsActualSpec(
  rows: QueryResultRow[],
  ctx: PlanContext,
  range: DateRange,
): ViewSpec {
  const label = rangeText(range);
  const title = t('ai_gen.plannedVsActual.title', { range: label });
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.plannedVsActual.empty', { range: label }), true);
  }

  const planned = sum(rows.map((row) => toNumber(row.planned)));
  const actual = sum(rows.map((row) => toNumber(row.actual)));
  const adherence = sharePct(actual, planned);
  const weeks = rows.map((row) => toText(row.week));
  const biggestGap = rows
    .map((row, index) => ({ week: weeks[index], gap: toNumber(row.planned) - toNumber(row.actual) }))
    .filter((entry) => entry.gap > 0)
    .sort((a, b) => b.gap - a.gap)[0];

  return spec(title, [
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.plannedVsActual.stat_planned'), value: planned, display: fmtNumber(planned, ctx.locale) },
        { label: t('ai_gen.plannedVsActual.stat_done'), value: actual, display: fmtNumber(actual, ctx.locale) },
        { label: t('ai_gen.plannedVsActual.stat_adherence'), value: adherence ?? 0, display: adherence === undefined ? '—' : fmtPercent(adherence, ctx.locale) },
        { label: t('ai_gen.plannedVsActual.stat_weeks'), value: rows.length, display: fmtNumber(rows.length, ctx.locale) },
      ],
    },
    {
      id: blockId('chart'),
      type: 'bar',
      title: t('ai_gen.plannedVsActual.chart_title', { range: label }),
      series: [
        { label: t('ai_gen.plannedVsActual.series_planned'), values: rows.map((row) => toNumber(row.planned)), categories: weeks, unit: 'sessions' },
        { label: t('ai_gen.plannedVsActual.series_done'), values: rows.map((row) => toNumber(row.actual)), categories: weeks, unit: 'sessions' },
      ],
      format: 'number',
      height: 200,
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: planned > 0 && actual >= planned ? 'positive' : planned > 0 && actual < planned ? 'warning' : 'neutral',
        text:
          planned === 0
            ? tCount('ai_gen.plannedVsActual.insight_unplanned', actual, {
                count: fmtNumber(actual, ctx.locale),
                range: label,
              }, ctx.locale)
            : tCount('ai_gen.plannedVsActual.insight_completed', planned, {
                actual: fmtNumber(actual, ctx.locale),
                planned: fmtNumber(planned, ctx.locale),
                range: label,
                note: biggestGap
                  ? t('ai_gen.plannedVsActual.note_gap', {
                      week: biggestGap.week,
                      count: fmtNumber(biggestGap.gap, ctx.locale),
                    })
                  : '',
              }, ctx.locale),
      },
    },
  ], {
    summary: t('ai_gen.plannedVsActual.summary', {
      actual: fmtNumber(actual, ctx.locale),
      planned: fmtNumber(planned, ctx.locale),
      range: label,
    }),
  });
}

const plannedVsActual: ExtraIntent = {
  // 10: a calendar-adherence question is narrower than any workout count, and
  // the lookahead keeps "spending plan" and "budget" with the budget intent.
  kind: 'plannedVsActualWorkouts',
  weight: 10,
  match: /^(?!.*\b(budget|presupuesto|spend|spending|gast\w*)\b).*\b(planned|schedule|scheduled|calendar|asignad\w+|programad\w+|previst\w+|cumplimiento|adherencia)\b/i,
  needsRange: true,
  build: (ctx, range) => ({
    sql: plannedVsActualSql(ctx, range),
    title: t('ai_gen.plannedVsActual.title', { range: rangeText(range) }),
  }),
  buildSpec: plannedVsActualSpec,
};

// ── 10 · Category movement between two periods ────────────────────────────────

const categoryMovementTitle = (range: DateRange): string =>
  t('ai_gen.categoryMovement.title', { range: rangeText(range) });

function categoryMovementSql(ctx: PlanContext, range: DateRange): string {
  const previous = previousRange(range);
  const prevFrom = previous?.from ?? range.from;
  // `category_id` is text while `finance_categories.id` is an integer rowid; the
  // app keys a category by its Convex id, so the join has to go the same way.
  return `SELECT COALESCE(c.name, 'Uncategorised') AS category,
       COALESCE(SUM(CASE WHEN t.day_key >= '${range.from}' AND t.day_key < '${range.to}' THEN ABS(t.amount) ELSE 0 END), 0) AS currentValue,
       COALESCE(SUM(CASE WHEN t.day_key >= '${prevFrom}' AND t.day_key < '${range.from}' THEN ABS(t.amount) ELSE 0 END), 0) AS previousValue,
       CASE WHEN '${prevFrom}' < '${range.from}' THEN 1 ELSE 0 END AS hasPrevious
FROM finance_transactions t
LEFT JOIN finance_categories c
  ON c.user_id = t.user_id AND COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id
WHERE t.user_id = ${uid(ctx)} AND t.kind = 'expense'
  AND t.day_key >= '${prevFrom}' AND t.day_key < '${range.to}'
GROUP BY category
HAVING currentValue > 0 OR previousValue > 0
ORDER BY ABS(currentValue - previousValue) DESC`;
}

function categoryMovementSpec(
  rows: QueryResultRow[],
  ctx: PlanContext,
  range: DateRange,
): ViewSpec {
  const title = categoryMovementTitle(range);
  const label = rangeText(range);
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.categoryMovement.empty', { range: label }));
  }

  const hasPrevious = rows.some((row) => toNumber(row.hasPrevious) === 1);
  const movers = rows.map((row) => ({
    category: categoryLabel(row.category),
    current: toNumber(row.currentValue),
    previous: toNumber(row.previousValue),
    change: toNumber(row.currentValue) - toNumber(row.previousValue),
  }));
  const sorted = [...movers].sort((a, b) => b.change - a.change);
  const top = sorted.slice(0, 10);
  const biggestUp = sorted[sorted.length - 1];
  const biggestDown = sorted[0];
  const previousLabel = t('ai_gen.common.stat_previous');

  const blocks: Block[] = [
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: label, value: sum(movers.map((m) => m.current)), display: fmtCurrency(sum(movers.map((m) => m.current)), ctx.locale) },
        { label: previousLabel, value: sum(movers.map((m) => m.previous)), display: fmtCurrency(sum(movers.map((m) => m.previous)), ctx.locale) },
        { label: t('ai_gen.categoryMovement.stat_categories'), value: movers.length, display: fmtNumber(movers.length, ctx.locale) },
        { label: t('ai_gen.categoryMovement.stat_moved'), value: movers.filter((m) => m.change !== 0).length, display: fmtNumber(movers.filter((m) => m.change !== 0).length, ctx.locale) },
      ],
    },
    {
      id: blockId('table'),
      type: 'table',
      title: t('ai_gen.categoryMovement.table_title'),
      columns: [
        { key: 'category', header: t('ai_gen.common.header_category') },
        { key: 'current', header: label, numeric: true },
        { key: 'previous', header: previousLabel, numeric: true },
        { key: 'change', header: t('ai_gen.common.header_change'), numeric: true },
      ],
      rows: sorted.slice(0, MAX_TABLE_ROWS).map((mover) => ({
        category: mover.category,
        current: fmtCurrency(mover.current, ctx.locale),
        previous: fmtCurrency(mover.previous, ctx.locale),
        change: hasPrevious
          ? `${mover.change > 0 ? '+' : ''}${fmtCurrency(mover.change, ctx.locale)}`
          : '—',
      })),
    },
  ];

  if (movers.length > 1) {
    blocks.push({
      id: blockId('chart'),
      type: 'bar',
      title: t('ai_gen.categoryMovement.chart_title'),
      series: [
        {
          label: label,
          values: top.map((mover) => mover.current),
          categories: top.map((mover) => mover.category.slice(0, 24)),
          unit: 'EUR',
        },
        {
          label: previousLabel,
          values: top.map((mover) => mover.previous),
          categories: top.map((mover) => mover.category.slice(0, 24)),
          unit: 'EUR',
        },
      ],
      format: 'currency',
      height: 200,
    });
  }

  blocks.push({
    id: blockId('insight'),
    type: 'insight',
    insight: !hasPrevious
      ? { tone: 'neutral', text: t('ai_gen.categoryMovement.insight_no_previous') }
      : {
          tone: (biggestUp?.change ?? 0) > 0 ? 'warning' : 'positive',
          text: t('ai_gen.categoryMovement.insight_movers', {
            up: biggestUp?.category ?? '—',
            upAmount: fmtCurrency(biggestUp?.change ?? 0, ctx.locale),
            down: biggestDown?.category ?? '—',
            downAmount: fmtCurrency(biggestDown?.change ?? 0, ctx.locale),
          }),
        },
  });

  return spec(title, blocks, {
    summary: t('ai_gen.categoryMovement.summary', { count: fmtNumber(movers.length, ctx.locale) }),
  });
}

const categoryMovement: ExtraIntent = {
  // 11: "which categories grew" is strictly more specific than the 10-weight
  // `spendByCategory`, so it has to out-rank it; the lookahead keeps a plain
  // category breakdown with the built-in intent.
  kind: 'categoryMonthOverMonth',
  weight: 11,
  match: /\b(month[- ]over[- ]month|month[- ]to[- ]month|mes a mes|intermonthly)\b|.*\bcategor\w*\b.*\b(grew|grow|creci\w+|cambi\w+|cambiar\w+|subieron|bajaron|increase\w*|decrease\w*|changed|movement|crecimiento|cambio)\b|\b(categor\w*|categor[ií]a\w*)\b.*\b(que (?:creci|subieron|bajaron|cambiaron))\b/i,
  needsRange: true,
  build: (ctx, range) => ({
    sql: categoryMovementSql(ctx, range),
    title: categoryMovementTitle(range),
  }),
  buildSpec: categoryMovementSpec,
};

// ── 11 · Commitment load against typical spend ────────────────────────────────

/** Trailing year ending today: the baseline for a "typical month". */
function trailingYear(ctx: PlanContext): { from: string; to: string } {
  const to = dayKeyOf(ctx.now);
  return { from: addDaysToKey(to, -365), to };
}

function commitmentLoadSql(ctx: PlanContext): string {
  const baseline = trailingYear(ctx);
  // Only the fixed cadences can be normalised to a month from the stored
  // frequency; `manual` and unknown values stay NULL rather than guessed.
  return `SELECT r.name AS name,
       COALESCE(r.kind, '') AS kind,
       COALESCE(r.frequency, '') AS frequency,
       ABS(COALESCE(r.amount, 0)) AS amount,
       CASE r.frequency
         WHEN 'daily' THEN ABS(COALESCE(r.amount, 0)) * 30.0
         WHEN 'weekly' THEN ABS(COALESCE(r.amount, 0)) * 4.345
         WHEN 'semiMonthly' THEN ABS(COALESCE(r.amount, 0)) * 2.0
         WHEN 'monthly' THEN ABS(COALESCE(r.amount, 0))
         WHEN 'intervalMonths' THEN ABS(COALESCE(r.amount, 0)) / MAX(COALESCE(r.interval, 1), 1)
         WHEN 'yearly' THEN ABS(COALESCE(r.amount, 0)) / 12.0
         WHEN 'intervalYears' THEN ABS(COALESCE(r.amount, 0)) / (12.0 * MAX(COALESCE(r.interval, 1), 1))
         ELSE NULL
       END AS monthlyEquivalent,
       (SELECT COALESCE(SUM(ABS(t2.amount)), 0) / 12.0
          FROM finance_transactions t2
         WHERE t2.user_id = r.user_id AND t2.kind = 'expense'
           AND t2.day_key >= '${baseline.from}' AND t2.day_key < '${baseline.to}') AS baselineMonthly
FROM finance_recurring r
WHERE r.user_id = ${uid(ctx)} AND r.is_active = 1
ORDER BY monthlyEquivalent DESC`;
}

function commitmentLoadSpec(rows: QueryResultRow[], ctx: PlanContext): ViewSpec {
  const title = t('ai_gen.commitmentLoad.title');
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.commitmentLoad.empty'));
  }

  const expenses = rows.filter((row) => toText(row.kind) !== 'income');
  const monthlyValues = expenses
    .map((row) => row.monthlyEquivalent)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const committed = sum(monthlyValues);
  const baseline = toNumber(rows[0].baselineMonthly);
  const share = sharePct(committed, baseline);
  const flexible = Math.max(0, baseline - committed);
  const unnormalised = expenses.length - monthlyValues.length;
  const largest = expenses.reduce(
    (best, row) => (toNumber(row.monthlyEquivalent) > toNumber(best?.monthlyEquivalent) ? row : best),
    expenses[0],
  );
  const tone = share === undefined ? 'neutral' : share > 60 ? 'critical' : share > 40 ? 'warning' : 'positive';
  const unnormalisedNote =
    unnormalised > 0
      ? t('ai_gen.commitmentLoad.note_unnormalised', { count: fmtNumber(unnormalised, ctx.locale) })
      : '';

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.commitmentLoad.kpi_label'),
      value: committed,
      display: fmtCurrency(committed, ctx.locale),
      hint: t('ai_gen.commitmentLoad.kpi_hint', {
        share: fmtPercent(sharePct(monthlyValues.length, expenses.length) ?? 0, ctx.locale),
      }),
    },
    {
      id: blockId('stats'),
      type: 'statGroup',
      stats: [
        { label: t('ai_gen.commitmentLoad.stat_committed'), value: committed, display: fmtCurrency(committed, ctx.locale) },
        { label: t('ai_gen.commitmentLoad.stat_typical'), value: baseline, display: fmtCurrency(baseline, ctx.locale) },
        { label: t('ai_gen.commitmentLoad.stat_share'), value: share ?? 0, display: share === undefined ? '—' : fmtPercent(share, ctx.locale) },
        { label: t('ai_gen.commitmentLoad.stat_flexible'), value: flexible, display: fmtCurrency(flexible, ctx.locale) },
      ],
    },
    {
      id: blockId('list'),
      type: 'list',
      title: t('ai_gen.commitmentLoad.list_title'),
      items: expenses
        .slice()
        .sort((a, b) => toNumber(b.monthlyEquivalent) - toNumber(a.monthlyEquivalent))
        .slice(0, MAX_LIST_ITEMS)
        .map((row) => {
          const monthly = toNumber(row.monthlyEquivalent);
          const rowShare = sharePct(monthly, baseline);
          return {
            title: toText(row.name) || t('ai_gen.common.recurring_item'),
            subtitle: `${toText(row.frequency) || t('ai_gen.commitmentLoad.subtitle_unknown')} · ${rowShare === undefined ? t('ai_gen.commitmentLoad.subtitle_no_baseline') : t('ai_gen.commitmentLoad.subtitle_share', { share: fmtPercent(rowShare, ctx.locale) })}`,
            value: monthly > 0
              ? t('ai_gen.commitmentLoad.value_per_month', { amount: fmtCurrency(monthly, ctx.locale) })
              : '—',
            tone: (rowShare ?? 0) > 15 ? ('danger' as const) : ('neutral' as const),
          };
        }),
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone,
        text:
          share === undefined
            ? t('ai_gen.commitmentLoad.insight_no_baseline', {
                amount: fmtCurrency(committed, ctx.locale),
                note: unnormalisedNote,
              })
            : t('ai_gen.commitmentLoad.insight_share', {
                share: fmtPercent(share, ctx.locale),
                flexible: fmtCurrency(flexible, ctx.locale),
                note_largest: toText(largest?.name)
                  ? t('ai_gen.commitmentLoad.note_largest', {
                      name: toText(largest?.name),
                      amount: fmtCurrency(toNumber(largest?.monthlyEquivalent), ctx.locale),
                    })
                  : '',
                note_unnormalised: unnormalisedNote,
              }),
      },
    },
  ], {
    summary: t('ai_gen.commitmentLoad.summary', { amount: fmtCurrency(committed, ctx.locale) }),
  });
}

const commitmentLoad: ExtraIntent = {
  // 10: the share framing is unambiguous and is not what `recurringCommitments`
  // (9) answers, so out-ranking it costs nothing. The matcher deliberately
  // avoids the plain "recurring"/"subscription" words so that intent keeps its
  // listing questions.
  kind: 'subscriptionLoad',
  weight: 10,
  match: /\b(share of (?:my |the )?(?:spending|expenses|budget)|proportion of (?:my |the )?(?:spending|expenses)|percentage of (?:my |the )?(?:spending|expenses)|obligations?|committed monthly|commitment load|fixed cost (?:share|load)|gastos fijos|porcentaje de (?:mis |los )?gastos|cu[aá]nto (?:de )?(?:mi |mis )?(?:gasto|presupuesto|gastos) (?:es|son) (?:suscrit|recurrente|fijos)|cu[aá]nto (?:comprometen|comprometer))\b/i,
  needsRange: false,
  build: (ctx) => ({ sql: commitmentLoadSql(ctx), title: t('ai_gen.commitmentLoad.title') }),
  buildSpec: commitmentLoadSpec,
};

// ── 12 · Goal progress ────────────────────────────────────────────────────────

function goalProgressSql(ctx: PlanContext): string {
  return `SELECT g.name AS name,
       COALESCE(g.pillar, '') AS pillar,
       COALESCE(g.target_amount, 0) AS targetAmount,
       COALESCE(g.start_day_key, '') AS startDayKey,
       g.estimated_goal_day_key AS deadline,
       g.user_monthly_pace AS monthlyPace,
       (SELECT COALESCE(SUM(w.amount), 0) FROM finance_wealth_allocations w
         WHERE w.user_id = g.user_id AND w.goal_id = g.id AND w.purpose = 'goal') AS saved,
       (SELECT COALESCE(SUM(ABS(br.amount)), 0) FROM finance_budget_rules br
         WHERE br.user_id = g.user_id AND br.goal_id = g.id AND br.is_active = 1) AS plannedMonthly
FROM finance_goals g
WHERE g.user_id = ${uid(ctx)} AND g.is_active = 1
ORDER BY targetAmount DESC`;
}

/** The planner's own pace verdict, rendered in the user's language. */
function goalStatusLabel(status: string): string {
  return t(`ai_gen.goalProgress.status_${status}`);
}

function goalProgressSpec(rows: QueryResultRow[], ctx: PlanContext): ViewSpec {
  const title = t('ai_gen.goalProgress.title');
  if (rows.length === 0) {
    return emptySpec(title, t('ai_gen.goalProgress.empty'));
  }

  const today = dayKeyOf(ctx.now);
  const goals = rows.map((row) => {
    const target = toNumber(row.targetAmount);
    const saved = toNumber(row.saved);
    const deadline = toText(row.deadline);
    const start = toText(row.startDayKey);
    const progress = sharePct(saved, target) ?? 0;

    // Same expectation the app's goal pace applies: a straight line from the
    // start date to the deadline.
    let expected = 0;
    if (deadline && start) {
      const total = Math.max(1, monthsBetweenKeys(start, deadline));
      const elapsed = Math.max(0, monthsBetweenKeys(start, today));
      expected = target * (elapsed / total);
    }
    const status = expected > 0
      ? saved >= expected * 1.05 ? 'ahead' : saved < expected * 0.95 ? 'behind' : 'on track'
      : saved > 0 ? 'ahead' : 'on track';

    return {
      name: toText(row.name) || t('ai_gen.common.goal_name'),
      pillar: toText(row.pillar),
      target,
      saved,
      deadline,
      plannedMonthly: toNumber(row.plannedMonthly),
      progress,
      status,
    };
  });

  const totalTarget = sum(goals.map((goal) => goal.target));
  const totalSaved = sum(goals.map((goal) => goal.saved));
  const overall = sharePct(totalSaved, totalTarget) ?? 0;
  const furthest = goals.reduce((best, goal) => (goal.progress > best.progress ? goal : best), goals[0]);
  const behind = goals.filter((goal) => goal.status === 'behind');
  const pace = sum(goals.map((goal) => goal.plannedMonthly));
  const monthsToClear = pace > 0 && totalTarget > totalSaved ? (totalTarget - totalSaved) / pace : 0;

  return spec(title, [
    {
      id: blockId('kpi'),
      type: 'kpi',
      label: t('ai_gen.goalProgress.kpi_label'),
      value: totalSaved,
      display: fmtCurrency(totalSaved, ctx.locale),
      delta: overall,
      deltaPositiveIsGood: true,
      hint: t('ai_gen.goalProgress.kpi_hint', {
        share: fmtPercent(overall, ctx.locale),
        target: fmtCurrency(totalTarget, ctx.locale),
      }),
    },
    {
      id: blockId('table'),
      type: 'table',
      title: t('ai_gen.goalProgress.table_title'),
      columns: [
        { key: 'goal', header: t('ai_gen.goalProgress.header_goal') },
        { key: 'saved', header: t('ai_gen.goalProgress.header_saved'), numeric: true },
        { key: 'target', header: t('ai_gen.goalProgress.header_target'), numeric: true },
        { key: 'progress', header: t('ai_gen.goalProgress.header_progress'), numeric: true },
        { key: 'status', header: t('ai_gen.goalProgress.header_pace') },
      ],
      rows: goals.slice(0, MAX_TABLE_ROWS).map((goal) => ({
        goal: goal.name,
        saved: fmtCurrency(goal.saved, ctx.locale),
        target: fmtCurrency(goal.target, ctx.locale),
        progress: fmtPercent(goal.progress, ctx.locale),
        status: goal.deadline
          ? t('ai_gen.goalProgress.status_deadline', {
              status: goalStatusLabel(goal.status),
              deadline: goal.deadline,
            })
          : goalStatusLabel(goal.status),
      })),
    },
    {
      id: blockId('insight'),
      type: 'insight',
      insight: {
        tone: behind.length > 0 ? 'warning' : 'positive',
        text:
          behind.length > 0
            ? t('ai_gen.goalProgress.insight_behind', {
                furthest: furthest?.name ?? '—',
                share: fmtPercent(furthest?.progress ?? 0, ctx.locale),
                behind: behind.map((goal) => goal.name).join(', '),
                verb: t(behind.length === 1 ? 'ai_gen.goalProgress.verb_is' : 'ai_gen.goalProgress.verb_are'),
              })
            : t('ai_gen.goalProgress.insight_on_track', {
                furthest: furthest?.name ?? '—',
                share: fmtPercent(furthest?.progress ?? 0, ctx.locale),
                note:
                  monthsToClear > 0
                    ? t('ai_gen.goalProgress.note_months', {
                        pace: fmtCurrency(pace, ctx.locale),
                        months: fmtNumber(monthsToClear, ctx.locale),
                      })
                    : '',
              }),
      },
    },
  ], {
    summary: t('ai_gen.goalProgress.summary', {
      share: fmtPercent(overall, ctx.locale),
      target: fmtCurrency(totalTarget, ctx.locale),
      count: fmtNumber(goals.length, ctx.locale),
    }),
  });
}

const goalProgress: ExtraIntent = {
  // 10: nothing in the built-in table reads goals and "progress" is a strong
  // signal, so this can sit at the top without a lookahead.
  kind: 'goalProgress',
  weight: 10,
  match: /\b(goals?|goal progress|metas?|metas de ahorro|ahorro|objetivos?|savings goal|progress)\b/i,
  needsRange: false,
  build: (ctx) => ({ sql: goalProgressSql(ctx), title: t('ai_gen.goalProgress.title') }),
  buildSpec: goalProgressSpec,
};

// ── Table ─────────────────────────────────────────────────────────────────────

export const EXTRA_INTENTS: ExtraIntent[] = [
  spendComparison,
  spendCumulative,
  spendByStore,
  spendByHour,
  averageDailySpend,
  loanStatus,
  healthMeasurementTrend,
  workoutPersonalBests,
  plannedVsActual,
  categoryMovement,
  commitmentLoad,
  goalProgress,
];
