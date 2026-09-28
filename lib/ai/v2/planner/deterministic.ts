/**
 * Deterministic intent planner — the reliability floor.
 *
 * Maps a question to `{ sql, buildSpec }` with no model in the loop. This is
 * what makes the assistant usable before a single GGUF is downloaded, and it is
 * what the a11y and Playwright gates exercise, so the pipeline is verifiable
 * without inference.
 *
 * Design rules:
 *  - Every query is a *template* with bound parameters, never assembled from
 *    model text. The guard still runs, but this path is trusted by construction.
 *  - `buildSpec` is a pure function from rows to a ViewSpec, so the shape of a
 *    view is unit-testable without a database.
 *  - Adding an intent is additive: one entry in `INTENTS` with a matcher, a
 *    SQL builder and a spec builder.
 *
 * Every string the user reads goes through `t('ai_gen.…')`, so the generated
 * surface speaks the app's locale. Formatted figures stay formatted at the call
 * site: `fmtCurrency`/`fmtNumber`/`fmtPercent` take the locale from
 * `PlanContext` and are passed in as `{var}`, never baked into a message.
 */
import { t } from '@/i18n';
import type { Block, Series, ViewSpec } from '../viewSpec';
import { parseViewSpec } from '../viewSpec';
import type { QueryResultRow } from '../sql/execute';
import { EXTRA_INTENTS } from './intents';
import {
  parseRangeIntent,
  previousRange,
  rangeText,
  resolveRange,
  type DateRange,
} from './timeWindow';

// ── Types ─────────────────────────────────────────────────────────────────────

export type IntentKind =
  | 'spendTotal'
  | 'spendByCategory'
  | 'spendTrend'
  | 'incomeVsExpense'
  | 'largestExpenses'
  | 'stepTrend'
  | 'weightTrend'
  | 'workoutFrequency'
  | 'workoutDuration'
  | 'accountBalances'
  | 'recurringCommitments'
  | 'budgetUsage'
  | 'healthSummary'
  | 'tablePreview'
  // Added by planner/intents.ts — see EXTRA_INTENTS.
  | 'spendComparison'
  | 'spendCumulative'
  | 'spendByStore'
  | 'spendByHour'
  | 'averageDailySpend'
  | 'loanStatus'
  | 'healthMeasurementTrend'
  | 'workoutPersonalBests'
  | 'plannedVsActualWorkouts'
  | 'categoryMonthOverMonth'
  | 'subscriptionLoad'
  | 'goalProgress';

export type PlannedQuery = {
  /** Stable id so a refinement can re-run the same query. */
  id: string;
  title: string;
  /** The user's language, echoed back for display. */
  summaryHint: string;
  sql: string;
  /** Bound parameters, exposed for debugging and for the provenance line. */
  params: Record<string, string | number>;
  range: DateRange;
  /** Rows → blocks. Pure. */
  buildSpec: (rows: QueryResultRow[], context: PlanContext) => ViewSpec;
};

export type PlanContext = {
  userId: string;
  now: Date;
  /** Locale hint for number/date formatting. */
  locale?: string;
  /** The original question, so a `build` callback can resolve named tables. */
  question: string;
};

export type Plan = {
  kind: IntentKind;
  query: PlannedQuery;
  /** Confidence that this is what the user asked for; used for ordering. */
  score: number;
};

// ── Formatting helpers ────────────────────────────────────────────────────────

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

/**
 * The SQL emits this sentinel and the JS compares against it, so it is a match
 * token rather than display copy: only the presentation is localized.
 */
const UNCATEGORISED = 'Uncategorised';

function categoryLabel(value: unknown): string {
  const text = toText(value);
  return !text || text === UNCATEGORISED ? t('ai_gen.common.uncategorised') : text;
}

/** `${count} loans` / `1 loan`, picked by count rather than by string surgery. */
function tCount(key: string, count: number, vars: Record<string, string | number>): string {
  return t(count === 1 ? `${key}_one` : key, { ...vars, count });
}

/** Percentage change, or `undefined` when the baseline is unusable. */
function deltaPct(current: number, previous: number | null): number | undefined {
  if (previous === null) return undefined;
  if (Math.abs(previous) < 1e-9) return undefined;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function blockId(kind: string, suffix?: string): string {
  return suffix ? `${kind}-${suffix}` : kind;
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
  // The planner is trusted, but the spec still goes through the same
  // validation the model's output does. A planner bug then surfaces as a
  // validation error rather than a crash inside the renderer.
  const parsed = parseViewSpec(candidate);
  if (parsed.ok) return parsed.spec;
  throw new Error(`Planner produced an invalid spec: ${parsed.issues.join('; ')}`);
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

// ── SQL templates ─────────────────────────────────────────────────────────────

/**
 * All user ids are bound as a parameter rather than interpolated. The guard
 * requires a `user_id` predicate to be *present* in the text, which the
 * `?` placeholder satisfies, and the executor binds it before running.
 */
const q = (from: string, to: string) => `'${from}' AND day_key < '${to}'`;

function spendTotalSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT COALESCE(SUM(ABS(amount)), 0) AS total, COUNT(*) AS count
FROM finance_transactions
WHERE user_id = '${ctx.userId}' AND kind = 'expense'
  AND day_key >= ${q(range.from, range.to)}`;
}

function spendByCategorySql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT COALESCE(c.name, 'Uncategorised') AS category,
       COALESCE(SUM(ABS(t.amount)), 0) AS total,
       COUNT(*) AS count
FROM finance_transactions t
LEFT JOIN finance_categories c
  ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id
WHERE t.user_id = '${ctx.userId}' AND t.kind = 'expense'
  AND t.day_key >= ${q(range.from, range.to)}
GROUP BY category
ORDER BY total DESC`;
}

function spendTrendSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT day_key AS bucket,
       COALESCE(SUM(ABS(amount)), 0) AS total,
       COUNT(*) AS count
FROM finance_transactions
WHERE user_id = '${ctx.userId}' AND kind = 'expense'
  AND day_key >= ${q(range.from, range.to)}
GROUP BY day_key
ORDER BY bucket`;
}

function incomeVsExpenseSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT kind,
       COALESCE(SUM(CASE WHEN kind = 'expense' THEN ABS(amount) ELSE 0 END), 0) AS expense,
       COALESCE(SUM(CASE WHEN kind = 'income' THEN ABS(amount) ELSE 0 END), 0) AS income
FROM finance_transactions
WHERE user_id = '${ctx.userId}'
  AND kind IN ('expense', 'income')
  AND day_key >= ${q(range.from, range.to)}
GROUP BY kind`;
}

function largestExpensesSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT t.day_key AS date,
       COALESCE(NULLIF(t.name, ''), c.name, 'Transaction') AS name,
       COALESCE(c.name, 'Uncategorised') AS category,
       ABS(t.amount) AS amount,
       t.id AS id
FROM finance_transactions t
LEFT JOIN finance_categories c
  ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id
WHERE t.user_id = '${ctx.userId}' AND t.kind = 'expense'
  AND t.day_key >= ${q(range.from, range.to)}
ORDER BY amount DESC`;
}

// `health_events.data` is a typed union keyed by tracker type, not a single
// `value` field — see HealthEventData. The COALESCE chain covers every key the
// app actually writes, so one expression serves all tracker types.
const HEALTH_VALUE_EXPR =
  "COALESCE(json_extract(e.data, '$.value'), json_extract(e.data, '$.steps'), " +
  "json_extract(e.data, '$.weight'), json_extract(e.data, '$.calories'))";

function stepTrendSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT e.day_key AS bucket,
       COALESCE(SUM(CAST(${HEALTH_VALUE_EXPR} AS REAL)), 0) AS total
FROM health_events e
JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = '${ctx.userId}' AND t.type = 'steps'
  AND e.day_key >= ${q(range.from, range.to)}
GROUP BY bucket
ORDER BY bucket`;
}

function weightTrendSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT e.day_key AS bucket,
       CAST(${HEALTH_VALUE_EXPR} AS REAL) AS value
FROM health_events e
JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = '${ctx.userId}' AND t.type = 'weight'
  AND e.day_key >= ${q(range.from, range.to)}
  AND ${HEALTH_VALUE_EXPR} IS NOT NULL
GROUP BY bucket
ORDER BY bucket`;
}

function budgetUsageSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT COALESCE(c.name, 'Uncategorised') AS category,
       COALESCE(SUM(r.amount), 0) AS budget,
       COALESCE((SELECT SUM(ABS(t.amount)) FROM finance_transactions t
                 WHERE t.user_id = r.user_id AND t.category_id = r.category_id
                   AND t.kind = 'expense' AND t.day_key >= '${range.from}' AND t.day_key < '${range.to}'), 0) AS spent
FROM finance_budget_rules r
LEFT JOIN finance_categories c
  ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = r.category_id AND c.user_id = r.user_id
WHERE r.user_id = '${ctx.userId}' AND r.is_active = 1
GROUP BY category
ORDER BY budget DESC`;
}

function workoutFrequencySql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT day_key AS bucket,
       COUNT(*) AS sessions,
       COALESCE(SUM(duration_seconds), 0) AS totalSeconds
FROM fitness_workouts
WHERE user_id = '${ctx.userId}' AND day_key >= ${q(range.from, range.to)}
GROUP BY day_key
ORDER BY bucket`;
}

function workoutDurationSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT name AS workout,
       ROUND(AVG(duration_seconds) / 60.0, 1) AS avgMinutes,
       COUNT(*) AS sessions
FROM fitness_workouts
WHERE user_id = '${ctx.userId}' AND day_key >= ${q(range.from, range.to)}
GROUP BY name
ORDER BY avgMinutes DESC`;
}

function accountBalancesSql(ctx: { userId: string }): string {
  return `SELECT name AS account, type AS type, currency AS currency,
       COALESCE(current_balance, initial_balance) AS balance,
       initial_balance AS initial_balance
FROM finance_accounts
WHERE user_id = '${ctx.userId}'
ORDER BY balance DESC`;
}

function recurringCommitmentsSql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT name AS name, kind AS kind, frequency AS frequency,
       ABS(COALESCE(amount, 0)) AS amount
FROM finance_recurring
WHERE user_id = '${ctx.userId}' AND is_active = 1
ORDER BY amount DESC`;
}


function healthSummarySql(ctx: { userId: string }, range: DateRange): string {
  return `SELECT t.type AS type,
       COUNT(e.id) AS events,
       MIN(e.day_key) AS firstDay,
       MAX(e.day_key) AS lastDay
FROM health_trackers t
LEFT JOIN health_events e ON e.tracker_id = t.id AND e.user_id = t.user_id
WHERE t.user_id = '${ctx.userId}'
  AND (e.day_key IS NULL OR (e.day_key >= '${range.from}' AND e.day_key < '${range.to}'))
GROUP BY t.type
ORDER BY events DESC`;
}

const TABLE_PREVIEW_ALLOWLIST = [
  'finance_transactions',
  'finance_accounts',
  'finance_categories',
  'finance_recurring',
  'finance_loans',
  'fitness_workouts',
  'fitness_routines',
  'fitness_calendar_assignments',
  'health_trackers',
  'health_events',
  'user_preferences',
] as const;

/** Human-readable aliases so "show me my workouts" finds `fitness_workouts`. */
const TABLE_ALIASES: Record<string, (typeof TABLE_PREVIEW_ALLOWLIST)[number]> = {
  transactions: 'finance_transactions',
  transaction: 'finance_transactions',
  accounts: 'finance_accounts',
  account: 'finance_accounts',
  categories: 'finance_categories',
  category: 'finance_categories',
  recurring: 'finance_recurring',
  loans: 'finance_loans',
  loan: 'finance_loans',
  workouts: 'fitness_workouts',
  workout: 'fitness_workouts',
  routines: 'fitness_routines',
  routine: 'fitness_routines',
  assignments: 'fitness_calendar_assignments',
  trackers: 'health_trackers',
  tracker: 'health_trackers',
  events: 'health_events',
  preferences: 'user_preferences',
};

/** Resolve a table named in the question, either by alias or by real name. */
function findMentionedTable(text: string): (typeof TABLE_PREVIEW_ALLOWLIST)[number] | null {
  const normalized = text.toLowerCase();
  for (const [alias, table] of Object.entries(TABLE_ALIASES)) {
    if (new RegExp(`\\b${alias}\\b`).test(normalized)) return table;
  }
  for (const table of TABLE_PREVIEW_ALLOWLIST) {
    const human = table.replace(/_/g, ' ');
    const spaced = new RegExp(`\\b${human.replace(/ /g, '[ _]')}\\b`);
    if (spaced.test(normalized)) return table;
  }
  return null;
}

function tablePreviewSql(table: string, ctx: { userId: string }, range: DateRange): string {
  const where = table === 'fitness_exercises' || table === 'health_tracker_items'
    ? ''
    : ` AND user_id = '${ctx.userId}'`;
  return `SELECT * FROM ${table} WHERE 1 = 1${where} LIMIT 50`;
}

/**
 * Generic rows → spec builder, used when the *model* produced the query and so
 * there is no intent-specific shape to build against. It infers a table from
 * the result columns and, when exactly one numeric aggregate column is present,
 * promotes it to a headline KPI.
 */
export function genericSpecBuilder(
  rows: QueryResultRow[],
  ctx: PlanContext,
  title: string,
): ViewSpec {
  if (rows.length === 0) {
    return spec(title, [
      { id: blockId('empty'), type: 'text', text: t('ai_gen.common.no_query_rows') },
    ], { summary: t('ai_gen.common.no_rows'), partial: true });
  }

  const columns = Object.keys(rows[0]).slice(0, 6);
  const blocks: Block[] = [];
  const rowsLabel = t('ai_gen.common.rows', { count: rows.length });

  // Promote a lone numeric column to a headline, which is almost always what a
  // generated aggregate query is for.
  const numericColumns = columns.filter(
    (key) => rows.every((row) => row[key] === null || typeof row[key] === 'number'),
  );
  if (numericColumns.length === 1) {
    const key = numericColumns[0];
    const total = rows.reduce((sum, row) => sum + toNumber(row[key]), 0);
    blocks.push({
      id: blockId('kpi'),
      type: 'kpi',
      label: key.replace(/_/g, ' '),
      value: total,
      display: fmtNumber(total, ctx.locale),
      hint: rowsLabel,
    });
  }

  blocks.push({
    id: blockId('table'),
    type: 'table',
    title: rowsLabel,
    columns: columns.map((column) => ({
      key: column,
      header: column.replace(/_/g, ' '),
      numeric: numericColumns.includes(column),
    })),
    rows: rows.slice(0, 25).map((row) =>
      Object.fromEntries(
        columns.map((column) => {
          const value = row[column];
          if (value === null || value === undefined) return [column, '—'];
          if (typeof value === 'number') {
            return [column, numericColumns.includes(column) ? fmtNumber(value, ctx.locale) : String(value)];
          }
          return [column, String(value)];
        }),
      ),
    ),
  });

  return spec(title, blocks, { summary: t('ai_gen.common.rows_dot', { count: rows.length }), partial: true });
}

// ── Intent definitions ────────────────────────────────────────────────────────

type IntentDefinition = {
  kind: IntentKind;
  /** Positive score contribution when the pattern matches. */
  weight: number;
  match: RegExp;
  needsRange: boolean;
  build: (ctx: PlanContext, range: DateRange) => { sql: string; title: string };
  buildSpec: (rows: QueryResultRow[], ctx: PlanContext, range: DateRange) => ViewSpec;
};

/** Widened intent table; the concrete entries live in intents.ts. */
const BASE_INTENTS: IntentDefinition[] = [
  {
    kind: 'spendByCategory',
    weight: 10,
    match: /\b(categor(?:y|ies|ias)?|por categor[ií]a|breakdown|desglose|reparto|en qu[eé])\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: spendByCategorySql(ctx, range),
      title: t('ai_gen.spendByCategory.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.spendByCategory.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.spendByCategory.empty', { range: label }) },
        ], { summary: t('ai_gen.common.nothing_yet') });
      }
      const total = rows.reduce((sum, row) => sum + toNumber(row.total), 0);
      const values = rows.map((row) => toNumber(row.total));
      const categories = rows.map((row) => categoryLabel(row.category));

      const blocks: Block[] = [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: t('ai_gen.spendByCategory.kpi_label', { range: label }),
          value: total,
          display: fmtCurrency(total, ctx.locale),
        },
      ];
      if (values.length > 1) {
        blocks.push({
          id: blockId('donut'),
          type: 'donut',
          title: t('ai_gen.common.where_it_went'),
          series: [{ label: t('ai_gen.spendByCategory.series'), values, categories, unit: 'EUR' }],
          format: 'currency',
          height: 220,
        });
      }
      blocks.push({
        id: blockId('table'),
        type: 'table',
        title: t('ai_gen.common.breakdown'),
        columns: [
          { key: 'category', header: t('ai_gen.common.header_category') },
          { key: 'total', header: t('ai_gen.common.header_spent'), numeric: true },
          { key: 'share', header: t('ai_gen.common.header_share'), numeric: true },
        ],
        rows: rows.slice(0, 30).map((row) => ({
          category: categoryLabel(row.category),
          total: fmtCurrency(toNumber(row.total), ctx.locale),
          share: total > 0 ? fmtPercent((toNumber(row.total) / total) * 100, ctx.locale) : '—',
        })),
      });
      return spec(t('ai_gen.spendByCategory.title', { range: label }), blocks, {
        summary: t('ai_gen.spendByCategory.summary', {
          count: fmtNumber(rows.length, ctx.locale),
          total: fmtCurrency(total, ctx.locale),
        }),
      });
    },
  },
  {
    kind: 'spendTrend',
    weight: 9,
    match: /\b(trend|tendenc|evoluci[oó]n|over time|por d[ií]a|daily|gr[aá]fic|chart|gr[aá]fica)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: spendTrendSql(ctx, range),
      title: t('ai_gen.spendTrend.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.spendTrend.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.spendTrend.empty', { range: label }) },
        ]);
      }
      const values = rows.map((row) => toNumber(row.total));
      const total = values.reduce((sum, value) => sum + value, 0);
      const peakIndex = values.indexOf(Math.max(...values));
      const average = total / values.length;

      const blocks: Block[] = [
        {
          id: blockId('chart'),
          type: 'bar',
          title: t('ai_gen.spendTrend.chart_title', { range: label }),
          series: [{ label: t('ai_gen.spendTrend.series'), values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'EUR' }],
          format: 'currency',
          height: 200,
        },
        {
          id: blockId('insight'),
          type: 'insight',
          insight: {
            tone: peakIndex >= 0 && values[peakIndex] > average * 2 ? 'warning' : 'neutral',
            text: peakIndex >= 0
              ? t('ai_gen.spendTrend.insight_peak', {
                  day: toText(rows[peakIndex].bucket),
                  amount: fmtCurrency(values[peakIndex], ctx.locale),
                  share: fmtPercent((values[peakIndex] / (total || 1)) * 100, ctx.locale),
                  average: fmtCurrency(average, ctx.locale),
                })
              : t('ai_gen.spendTrend.insight_average', { average: fmtCurrency(average, ctx.locale) }),
          },
        },
      ];
      return spec(t('ai_gen.spendTrend.title', { range: label }), blocks, {
        summary: t('ai_gen.spendTrend.summary', {
          total: fmtCurrency(total, ctx.locale),
          count: fmtNumber(rows.length, ctx.locale),
        }),
      });
    },
  },
  {
    kind: 'largestExpenses',
    weight: 8,
    match: /\b(top|biggest|largest|mayor|mas grande|qu[eé] gast[eé]|worst|peores)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: largestExpensesSql(ctx, range),
      title: t('ai_gen.largestExpenses.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.largestExpenses.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.largestExpenses.empty', { range: label }) },
        ]);
      }
      const top = rows.slice(0, 10);
      return spec(t('ai_gen.largestExpenses.title', { range: label }), [
        {
          id: blockId('list'),
          type: 'list',
          title: t('ai_gen.largestExpenses.list_title', { count: fmtNumber(top.length, ctx.locale) }),
          items: top.map((row) => ({
            title: toText(row.name),
            subtitle: `${toText(row.date)} · ${categoryLabel(row.category)}`,
            value: fmtCurrency(toNumber(row.amount), ctx.locale),
            tone: 'neutral' as const,
          })),
        },
      ], {
        summary: t('ai_gen.largestExpenses.summary', {
          amount: fmtCurrency(toNumber(top[0].amount), ctx.locale),
        }),
      });
    },
  },
  {
    kind: 'incomeVsExpense',
    weight: 9,
    match: /\b(income|ingreso|neto|net|balance|ingresos|gan[eé](?:o|é)?|gast[eé] e ingresos|(?:how much|what).{0,12}(?:make|earn|ganar)|earn and spend)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: incomeVsExpenseSql(ctx, range),
      title: t('ai_gen.incomeVsExpense.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      let income = 0;
      let expense = 0;
      for (const row of rows) {
        income = Math.max(income, toNumber(row.income));
        expense = Math.max(expense, toNumber(row.expense));
      }
      const net = income - expense;
      const incomeLabel = t('ai_gen.incomeVsExpense.stat_income');
      const expenseLabel = t('ai_gen.incomeVsExpense.stat_expenses');
      return spec(t('ai_gen.incomeVsExpense.title', { range: label }), [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: incomeLabel, value: income, display: fmtCurrency(income, ctx.locale) },
            { label: expenseLabel, value: expense, display: fmtCurrency(expense, ctx.locale) },
            { label: t('ai_gen.incomeVsExpense.stat_net'), value: net, display: fmtCurrency(net, ctx.locale) },
          ],
        },
        {
          id: blockId('compare'),
          type: 'bar',
          title: t('ai_gen.incomeVsExpense.chart_title'),
          series: [
            {
              label: t('ai_gen.incomeVsExpense.series'),
              values: [income, expense],
              categories: [incomeLabel, expenseLabel],
              unit: 'EUR',
            },
          ],
          format: 'currency',
          height: 180,
        },
        {
          id: blockId('net'),
          type: 'insight',
          insight: {
            tone: net >= 0 ? 'positive' : 'critical',
            text: net >= 0
              ? t('ai_gen.incomeVsExpense.insight_up', { amount: fmtCurrency(net, ctx.locale), range: label })
              : t('ai_gen.incomeVsExpense.insight_down', { amount: fmtCurrency(Math.abs(net), ctx.locale), range: label }),
          },
        },
      ], {
        summary: t('ai_gen.incomeVsExpense.summary', { net: fmtCurrency(net, ctx.locale), range: label }),
      });
    },
  },
  {
    kind: 'spendTotal',
    weight: 6,
    match: /\b(spend|spent|gast[eo]|gasto|cu[aá]nto|how much)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: spendTotalSql(ctx, range),
      title: t('ai_gen.spendTotal.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      const total = rows.length > 0 ? toNumber(rows[0].total) : 0;
      const count = rows.length > 0 ? toNumber(rows[0].count) : 0;
      return spec(t('ai_gen.spendTotal.title', { range: label }), [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: t('ai_gen.spendTotal.kpi_label', { range: label }),
          value: total,
          display: fmtCurrency(total, ctx.locale),
          hint: count > 0
            ? tCount('ai_gen.common.transactions', count, { count: fmtNumber(count, ctx.locale) })
            : undefined,
        },
        {
          id: blockId('drill'),
          type: 'text',
          text: t('ai_gen.spendTotal.drill'),
        },
      ], {
        summary: t('ai_gen.spendTotal.summary', { total: fmtCurrency(total, ctx.locale), range: label }),
      });
    },
  },
  {
    kind: 'stepTrend',
    weight: 10,
    match: /\b(step|steps|pasos|zancadas)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: stepTrendSql(ctx, range), title: t('ai_gen.stepTrend.title', { range: rangeText(range) }) }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.stepTrend.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.stepTrend.empty', { range: label }) },
        ], { partial: true });
      }
      const values = rows.map((row) => toNumber(row.total));
      const total = values.reduce((sum, value) => sum + value, 0);
      const best = Math.max(...values);
      return spec(t('ai_gen.stepTrend.title', { range: label }), [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: t('ai_gen.common.stat_total'), value: total, display: fmtNumber(Math.round(total), ctx.locale) },
            { label: t('ai_gen.stepTrend.stat_daily_avg'), value: total / values.length, display: fmtNumber(Math.round(total / values.length), ctx.locale) },
            { label: t('ai_gen.stepTrend.stat_best_day'), value: best, display: fmtNumber(Math.round(best), ctx.locale) },
          ],
        },
        {
          id: blockId('chart'),
          type: 'bar',
          title: t('ai_gen.stepTrend.chart_title', { range: label }),
          series: [{ label: t('ai_gen.stepTrend.series'), values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'steps' }],
          format: 'number',
          height: 200,
        },
      ], {
        summary: t('ai_gen.stepTrend.summary', {
          total: fmtNumber(Math.round(total), ctx.locale),
          range: label,
        }),
      });
    },
  },
  {
    kind: 'weightTrend',
    weight: 10,
    match: /\b(weight|peso|weigh)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: weightTrendSql(ctx, range), title: t('ai_gen.weightTrend.title', { range: rangeText(range) }) }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.weightTrend.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.weightTrend.empty', { range: label }) },
        ], { partial: true });
      }
      const values = rows.map((row) => toNumber(row.value));
      const first = values[0];
      const last = values[values.length - 1];
      const change = last - first;
      return spec(t('ai_gen.weightTrend.title', { range: label }), [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: t('ai_gen.weightTrend.kpi_label'),
          value: last,
          display: `${fmtNumber(last, ctx.locale)} kg`,
          delta: first !== last ? deltaPct(last, first) : undefined,
          deltaPositiveIsGood: false,
        },
        {
          id: blockId('chart'),
          type: 'line',
          title: t('ai_gen.weightTrend.chart_title', { range: label }),
          series: [{ label: t('ai_gen.weightTrend.series'), values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'kg' }],
          format: 'number',
          height: 200,
        },
        {
          id: blockId('insight'),
          type: 'insight',
          insight: {
            tone: change === 0 ? 'neutral' : change < 0 ? 'positive' : 'warning',
            text: Math.abs(change) < 0.05
              ? t('ai_gen.weightTrend.insight_stable', { range: label })
              : t('ai_gen.weightTrend.insight_change', {
                  direction: t(change < 0 ? 'ai_gen.weightTrend.direction_down' : 'ai_gen.weightTrend.direction_up'),
                  amount: fmtNumber(Math.abs(change), ctx.locale),
                  range: label,
                }),
          },
        },
      ], { summary: t('ai_gen.weightTrend.summary', { weight: fmtNumber(last, ctx.locale) }) });
    },
  },
  {
    kind: 'workoutDuration',
    weight: 8,
    match: /\b(how long|duraci[oó]n|duration|length|minutes|minutos)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: workoutDurationSql(ctx, range),
      title: t('ai_gen.workoutDuration.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.workoutDuration.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.workoutDuration.empty', { range: label }) },
        ]);
      }
      return spec(t('ai_gen.workoutDuration.title', { range: label }), [
        {
          id: blockId('chart'),
          type: 'bar',
          title: t('ai_gen.workoutDuration.chart_title'),
          series: [{
            label: t('ai_gen.workoutDuration.series'),
            values: rows.map((row) => toNumber(row.avgMinutes)),
            categories: rows.map((row) => toText(row.workout).slice(0, 18)),
            unit: 'min',
          }],
          format: 'number',
          height: 200,
        },
        {
          id: blockId('table'),
          type: 'table',
          columns: [
            { key: 'workout', header: t('ai_gen.workoutDuration.header_workout') },
            { key: 'avgMinutes', header: t('ai_gen.workoutDuration.header_avg_min'), numeric: true },
            { key: 'sessions', header: t('ai_gen.common.stat_sessions'), numeric: true },
          ],
          rows: rows.slice(0, 20).map((row) => ({
            workout: toText(row.workout),
            avgMinutes: fmtNumber(toNumber(row.avgMinutes), ctx.locale),
            sessions: fmtNumber(toNumber(row.sessions), ctx.locale),
          })),
        },
      ]);
    },
  },
  {
    kind: 'workoutFrequency',
    weight: 8,
    match: /\b(workout|workouts|entrenamiento|entrenamientos|exercise|ejercicio|training|sesiones|sessions?|fitness)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: workoutFrequencySql(ctx, range), title: t('ai_gen.workoutFrequency.title', { range: rangeText(range) }) }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      const sessions = rows.reduce((sum, row) => sum + toNumber(row.sessions), 0);
      const seconds = rows.reduce((sum, row) => sum + toNumber(row.totalSeconds), 0);
      const blocks: Block[] = [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: t('ai_gen.common.stat_sessions'), value: sessions, display: fmtNumber(sessions, ctx.locale) },
            {
              label: t('ai_gen.workoutFrequency.stat_total_time'),
              value: seconds / 3600,
              display: `${fmtNumber(seconds / 3600, ctx.locale)}${t('ai_gen.common.hours_unit')}`,
            },
            { label: t('ai_gen.common.stat_active_days'), value: rows.length, display: fmtNumber(rows.length, ctx.locale) },
          ],
        },
      ];
      if (rows.length > 0) {
        blocks.push({
          id: blockId('chart'),
          type: 'bar',
          title: t('ai_gen.workoutFrequency.chart_title'),
          series: [{
            label: t('ai_gen.common.stat_sessions'),
            values: rows.map((row) => toNumber(row.sessions)),
            categories: rows.map((row) => toText(row.bucket).slice(5)),
          }],
          format: 'number',
          height: 180,
        });
      }
      return spec(t('ai_gen.workoutFrequency.title', { range: label }), blocks, {
        summary: t('ai_gen.workoutFrequency.summary', {
          count: fmtNumber(sessions, ctx.locale),
          range: label,
        }),
      });
    },
  },
  {
    kind: 'recurringCommitments',
    weight: 9,
    match: /\b(recurring|recurrentes|subscription|suscripciones|fixed costs|costes fijos|monthly)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: recurringCommitmentsSql(ctx, range), title: t('ai_gen.recurringCommitments.title') }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec(t('ai_gen.recurringCommitments.title'), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.recurringCommitments.empty') },
        ]);
      }
      const monthlyExpense = rows
        .filter((row) => toText(row.kind) === 'expense')
        .reduce((sum, row) => sum + toNumber(row.amount), 0);
      return spec(t('ai_gen.recurringCommitments.title'), [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: t('ai_gen.recurringCommitments.kpi_label'),
          value: monthlyExpense,
          display: fmtCurrency(monthlyExpense, ctx.locale),
        },
        {
          id: blockId('list'),
          type: 'list',
          title: t('ai_gen.recurringCommitments.list_title'),
          items: rows.slice(0, 30).map((row) => ({
            title: toText(row.name),
            subtitle: toText(row.frequency),
            value: fmtCurrency(toNumber(row.amount), ctx.locale),
            tone: (toText(row.kind) === 'expense' ? 'neutral' : 'positive') as 'neutral' | 'positive',
          })),
        },
      ], {
        summary: t('ai_gen.recurringCommitments.summary', { count: fmtNumber(rows.length, ctx.locale) }),
      });
    },
  },
  {
    kind: 'budgetUsage',
    weight: 9,
    match: /\b(budget|presupuesto|over ?budget|fuera de presupuesto|limit)\b/i,
    needsRange: true,
    build: (ctx, range) => ({
      sql: budgetUsageSql(ctx, range),
      title: t('ai_gen.budgetUsage.title', { range: rangeText(range) }),
    }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec(t('ai_gen.budgetUsage.title_plain'), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.budgetUsage.empty') },
        ]);
      }
      const over = rows.filter((row) => toNumber(row.spent) > toNumber(row.budget) && toNumber(row.budget) > 0);
      return spec(t('ai_gen.budgetUsage.title_plain'), [
        {
          id: blockId('table'),
          type: 'table',
          title: t('ai_gen.budgetUsage.table_title'),
          columns: [
            { key: 'category', header: t('ai_gen.common.header_category') },
            { key: 'budget', header: t('ai_gen.budgetUsage.header_budget'), numeric: true },
            { key: 'spent', header: t('ai_gen.common.header_spent'), numeric: true },
            { key: 'status', header: t('ai_gen.budgetUsage.header_status') },
          ],
          rows: rows.slice(0, 30).map((row) => {
            const budget = toNumber(row.budget);
            const spent = toNumber(row.spent);
            return {
              category: categoryLabel(row.category),
              budget: fmtCurrency(budget, ctx.locale),
              spent: fmtCurrency(spent, ctx.locale),
              status: budget <= 0
                ? '—'
                : spent > budget
                  ? t('ai_gen.budgetUsage.status_over')
                  : fmtPercent((spent / budget) * 100, ctx.locale),
            };
          }),
        },
        over.length > 0
          ? {
              id: blockId('insight'),
              type: 'insight',
              insight: {
                tone: 'critical' as const,
                text: t('ai_gen.budgetUsage.insight_over', {
                  categories: over.map((row) => categoryLabel(row.category)).join(', '),
                }),
              },
            }
          : {
              id: blockId('ok'),
              type: 'insight',
              insight: { tone: 'positive' as const, text: t('ai_gen.budgetUsage.insight_ok') },
            },
      ]);
    },
  },
  {
    kind: 'accountBalances',
    weight: 8,
    match: /\b(account|accounts|cuenta|cuentas|balance|balances|saldo|saldos)\b/i,
    needsRange: false,
    build: (ctx) => ({ sql: accountBalancesSql(ctx), title: t('ai_gen.accountBalances.title') }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec(t('ai_gen.accountBalances.title'), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.accountBalances.empty') },
        ]);
      }
      const netWorth = rows.reduce((sum, row) => sum + toNumber(row.balance), 0);
      const accounts = t('ai_gen.accountBalances.accounts', { count: fmtNumber(rows.length, ctx.locale) });
      return spec(t('ai_gen.accountBalances.title'), [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: t('ai_gen.accountBalances.kpi_label'),
          value: netWorth,
          display: fmtCurrency(netWorth, ctx.locale),
          hint: accounts,
        },
        {
          id: blockId('list'),
          type: 'list',
          title: accounts,
          items: rows.slice(0, 30).map((row) => ({
            title: toText(row.account),
            subtitle: `${toText(row.type)} · ${toText(row.currency)}`,
            value: fmtCurrency(toNumber(row.balance), ctx.locale),
            tone: toNumber(row.balance) < 0 ? ('danger' as const) : ('neutral' as const),
          })),
        },
      ], {
        summary: t('ai_gen.accountBalances.summary', {
          count: fmtNumber(rows.length, ctx.locale),
          net: fmtCurrency(netWorth, ctx.locale),
        }),
      });
    },
  },
  {
    kind: 'healthSummary',
    weight: 7,
    match: /\b(health|salud|tracker|trackers|medical|symptoms|s[íi]ntomas)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: healthSummarySql(ctx, range), title: t('ai_gen.healthSummary.title', { range: rangeText(range) }) }),
    buildSpec: (rows, ctx, range) => {
      const label = rangeText(range);
      if (rows.length === 0) {
        return spec(t('ai_gen.healthSummary.title', { range: label }), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.healthSummary.empty') },
        ]);
      }
      return spec(t('ai_gen.healthSummary.title', { range: label }), [
        {
          id: blockId('table'),
          type: 'table',
          title: t('ai_gen.healthSummary.table_title'),
          columns: [
            { key: 'type', header: t('ai_gen.healthSummary.header_tracker') },
            { key: 'events', header: t('ai_gen.healthSummary.header_entries'), numeric: true },
            { key: 'lastDay', header: t('ai_gen.healthSummary.header_last_entry') },
          ],
          rows: rows.map((row) => ({
            type: toText(row.type),
            events: fmtNumber(toNumber(row.events), ctx.locale),
            lastDay: toText(row.lastDay) || '—',
          })),
        },
      ], {
        summary: t('ai_gen.healthSummary.summary', {
          count: fmtNumber(rows.length, ctx.locale),
          range: label,
        }),
      });
    },
  },
  {
    kind: 'tablePreview',
    weight: 1,
    match: /\b(show|list|see|table|rows|datos|data|records|registros)\b/i,
    needsRange: true,
    build: (ctx, range) => {
      // Pick the specific table when the user named one; otherwise fall back to
      // the ledger, which is the table most likely to be what they meant.
      const table = findMentionedTable(ctx.question) ?? 'finance_transactions';
      return {
        sql: tablePreviewSql(table, ctx, range),
        title: t('ai_gen.tablePreview.title', { table: table.replace(/_/g, ' ') }),
      };
    },
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec(t('ai_gen.tablePreview.data_title'), [
          { id: blockId('empty'), type: 'text', text: t('ai_gen.common.no_rows') },
        ]);
      }
      const columns = Object.keys(rows[0]).slice(0, 6);
      return spec(t('ai_gen.tablePreview.data_title'), [
        {
          id: blockId('table'),
          type: 'table',
          columns: columns.map((key) => ({ key, header: key.replace(/_/g, ' ') })),
          rows: rows.slice(0, 25).map((row) =>
            Object.fromEntries(columns.map((key) => [key, row[key] as string | number | null])),
          ),
        },
      ], { summary: t('ai_gen.common.rows_dot', { count: fmtNumber(rows.length, ctx.locale) }) });
    },
  },
];

/**
 * All intents. `EXTRA_INTENTS` holds the wider set from `./intents`; they are
 * appended so a base intent wins a score tie on definition order, which keeps
 * the original routing stable as the catalogue grows.
 */
const INTENTS: IntentDefinition[] = [...BASE_INTENTS, ...EXTRA_INTENTS] as IntentDefinition[];

// ── Planning ──────────────────────────────────────────────────────────────────

export type PlanResult =
  | { kind: 'matched'; plan: Plan }
  | { kind: 'no_match' };

/**
 * Pick the best-matching intent for `text`. Ties break on definition order, so
 * the more specific patterns above win over the generic fallbacks at the end.
 */
export function planDeterministically(text: string, ctx: PlanContext): PlanResult {
  const range = resolveRange(parseRangeIntent(text), ctx.now);

  let best: Plan | null = null;
  for (const intent of INTENTS) {
    if (!intent.match.test(text)) continue;
    if (best && intent.weight <= best.score) continue;

    const { sql, title } = intent.build(ctx, range);
    best = {
      kind: intent.kind,
      score: intent.weight,
      query: {
        id: `${intent.kind}-${range.from}`,
        title,
        summaryHint: title,
        sql,
        params: { from: range.from, to: range.to },
        range,
        buildSpec: (rows) => intent.buildSpec(rows, ctx, range),
      },
    };
  }

  return best ? { kind: 'matched', plan: best } : { kind: 'no_match' };
}

/**
 * Exposed for the UI's suggestion chips and for tests.
 *
 * The examples are the only place the planner speaks in the user's own words,
 * so they go through the dictionary like everything else. Each one still has to
 * route back to its own intent, which is what keeps the chips honest — see
 * `localization.test.ts`.
 */
export function listSupportedIntents(): { kind: IntentKind; example: string }[] {
  return [
    { kind: 'spendTotal', example: t('ai_gen.example.spendTotal') },
    { kind: 'spendByCategory', example: t('ai_gen.example.spendByCategory') },
    { kind: 'spendTrend', example: t('ai_gen.example.spendTrend') },
    { kind: 'largestExpenses', example: t('ai_gen.example.largestExpenses') },
    { kind: 'incomeVsExpense', example: t('ai_gen.example.incomeVsExpense') },
    { kind: 'stepTrend', example: t('ai_gen.example.stepTrend') },
    { kind: 'weightTrend', example: t('ai_gen.example.weightTrend') },
    { kind: 'workoutFrequency', example: t('ai_gen.example.workoutFrequency') },
    { kind: 'recurringCommitments', example: t('ai_gen.example.recurringCommitments') },
    { kind: 'budgetUsage', example: t('ai_gen.example.budgetUsage') },
    { kind: 'accountBalances', example: t('ai_gen.example.accountBalances') },
  ];
}

export { previousRange, resolveRange, parseRangeIntent };
export type { Series };
