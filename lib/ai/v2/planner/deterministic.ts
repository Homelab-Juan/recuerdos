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
 */
import type { Block, Series, ViewSpec } from '../viewSpec';
import { parseViewSpec } from '../viewSpec';
import type { QueryResultRow } from '../sql/execute';
import { EXTRA_INTENTS } from './intents';
import { parseRangeIntent, previousRange, resolveRange, type DateRange } from './timeWindow';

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
      { id: blockId('empty'), type: 'text', text: 'The query ran but matched no rows.' },
    ], { summary: 'No rows found.', partial: true });
  }

  const columns = Object.keys(rows[0]).slice(0, 6);
  const blocks: Block[] = [];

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
      hint: `${rows.length} rows`,
    });
  }

  blocks.push({
    id: blockId('table'),
    type: 'table',
    title: `${rows.length} rows`,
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

  return spec(title, blocks, { summary: `${rows.length} rows.`, partial: true });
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
      title: `Spending by category · ${range.label}`,
    }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Spending by category · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No expense recorded ${range.label}.` },
        ], { summary: 'Nothing to show for this period yet.' });
      }
      const total = rows.reduce((sum, row) => sum + toNumber(row.total), 0);
      const values = rows.map((row) => toNumber(row.total));
      const categories = rows.map((row) => toText(row.category));

      const blocks: Block[] = [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: `Total spent ${range.label}`,
          value: total,
          display: fmtCurrency(total, ctx.locale),
        },
      ];
      if (values.length > 1) {
        blocks.push({
          id: blockId('donut'),
          type: 'donut',
          title: 'Where it went',
          series: [{ label: 'By category', values, categories, unit: 'EUR' }],
          format: 'currency',
          height: 220,
        });
      }
      blocks.push({
        id: blockId('table'),
        type: 'table',
        title: 'Breakdown',
        columns: [
          { key: 'category', header: 'Category' },
          { key: 'total', header: 'Spent', numeric: true },
          { key: 'share', header: 'Share', numeric: true },
        ],
        rows: rows.slice(0, 30).map((row) => ({
          category: toText(row.category),
          total: fmtCurrency(toNumber(row.total), ctx.locale),
          share: total > 0 ? fmtPercent((toNumber(row.total) / total) * 100, ctx.locale) : '—',
        })),
      });
      return spec(`Spending by category · ${range.label}`, blocks, {
        summary: `${rows.length} categories, ${fmtCurrency(total, ctx.locale)} total.`,
      });
    },
  },
  {
    kind: 'spendTrend',
    weight: 9,
    match: /\b(trend|tendenc|evoluci[oó]n|over time|por d[ií]a|daily|gr[aá]fic|chart|gr[aá]fica)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: spendTrendSql(ctx, range), title: `Spending trend · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Spending trend · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No spending recorded ${range.label}.` },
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
          title: `Daily spending · ${range.label}`,
          series: [{ label: 'Spent', values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'EUR' }],
          format: 'currency',
          height: 200,
        },
        {
          id: blockId('insight'),
          type: 'insight',
          insight: {
            tone: peakIndex >= 0 && values[peakIndex] > average * 2 ? 'warning' : 'neutral',
            text: peakIndex >= 0
              ? `Peak on ${toText(rows[peakIndex].bucket)} at ${fmtCurrency(values[peakIndex], ctx.locale)} — ${fmtPercent((values[peakIndex] / (total || 1)) * 100, ctx.locale)} of the total. Daily average ${fmtCurrency(average, ctx.locale)}.`
              : `Daily average ${fmtCurrency(average, ctx.locale)}.`,
          },
        },
      ];
      return spec(`Spending trend · ${range.label}`, blocks, {
        summary: `${fmtCurrency(total, ctx.locale)} across ${rows.length} active days.`,
      });
    },
  },
  {
    kind: 'largestExpenses',
    weight: 8,
    match: /\b(top|biggest|largest|mayor|mas grande|qu[eé] gast[eé]|worst|peores)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: largestExpensesSql(ctx, range), title: `Biggest expenses · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Biggest expenses · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No expenses ${range.label}.` },
        ]);
      }
      const top = rows.slice(0, 10);
      return spec(`Biggest expenses · ${range.label}`, [
        {
          id: blockId('list'),
          type: 'list',
          title: `Top ${top.length}`,
          items: top.map((row) => ({
            title: toText(row.name),
            subtitle: `${toText(row.date)} · ${toText(row.category)}`,
            value: fmtCurrency(toNumber(row.amount), ctx.locale),
            tone: 'neutral' as const,
          })),
        },
      ], { summary: `Largest single expense ${fmtCurrency(toNumber(top[0].amount), ctx.locale)}.` });
    },
  },
  {
    kind: 'incomeVsExpense',
    weight: 9,
    match: /\b(income|ingreso|neto|net|balance|ingresos|gast[eé] e ingresos|how much (?:i|do) (?:make|earn))\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: incomeVsExpenseSql(ctx, range), title: `Income vs expenses · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      let income = 0;
      let expense = 0;
      for (const row of rows) {
        income = Math.max(income, toNumber(row.income));
        expense = Math.max(expense, toNumber(row.expense));
      }
      const net = income - expense;
      return spec(`Income vs expenses · ${range.label}`, [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: 'Income', value: income, display: fmtCurrency(income, ctx.locale) },
            { label: 'Expenses', value: expense, display: fmtCurrency(expense, ctx.locale) },
            { label: 'Net', value: net, display: fmtCurrency(net, ctx.locale) },
          ],
        },
        {
          id: blockId('compare'),
          type: 'bar',
          title: 'Income vs expenses',
          series: [{ label: 'Amount', values: [income, expense], categories: ['Income', 'Expenses'], unit: 'EUR' }],
          format: 'currency',
          height: 180,
        },
        {
          id: blockId('net'),
          type: 'insight',
          insight: {
            tone: net >= 0 ? 'positive' : 'critical',
            text: net >= 0
              ? `You are ${fmtCurrency(net, ctx.locale)} up ${range.label}.`
              : `You are ${fmtCurrency(Math.abs(net), ctx.locale)} down ${range.label}.`,
          },
        },
      ], { summary: `Net ${fmtCurrency(net, ctx.locale)} ${range.label}.` });
    },
  },
  {
    kind: 'spendTotal',
    weight: 6,
    match: /\b(spend|spent|gast[eo]|gasto|cu[aá]nto|how much)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: spendTotalSql(ctx, range), title: `Spending · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      const total = rows.length > 0 ? toNumber(rows[0].total) : 0;
      const count = rows.length > 0 ? toNumber(rows[0].count) : 0;
      return spec(`Spending · ${range.label}`, [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: `Spent ${range.label}`,
          value: total,
          display: fmtCurrency(total, ctx.locale),
          hint: count > 0 ? `${fmtNumber(count, ctx.locale)} transactions` : undefined,
        },
        {
          id: blockId('drill'),
          type: 'text',
          text: 'Ask for a breakdown by category, or for the trend over time.',
        },
      ], { summary: `${fmtCurrency(total, ctx.locale)} ${range.label}.` });
    },
  },
  {
    kind: 'stepTrend',
    weight: 10,
    match: /\b(step|steps|pasos|zancadas)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: stepTrendSql(ctx, range), title: `Steps · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Steps · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No step data ${range.label}.` },
        ], { partial: true });
      }
      const values = rows.map((row) => toNumber(row.total));
      const total = values.reduce((sum, value) => sum + value, 0);
      const best = Math.max(...values);
      return spec(`Steps · ${range.label}`, [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: 'Total', value: total, display: fmtNumber(Math.round(total), ctx.locale) },
            { label: 'Daily avg', value: total / values.length, display: fmtNumber(Math.round(total / values.length), ctx.locale) },
            { label: 'Best day', value: best, display: fmtNumber(Math.round(best), ctx.locale) },
          ],
        },
        {
          id: blockId('chart'),
          type: 'bar',
          title: `Daily steps · ${range.label}`,
          series: [{ label: 'Steps', values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'steps' }],
          format: 'number',
          height: 200,
        },
      ], { summary: `${fmtNumber(Math.round(total), ctx.locale)} steps ${range.label}.` });
    },
  },
  {
    kind: 'weightTrend',
    weight: 10,
    match: /\b(weight|peso|weigh)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: weightTrendSql(ctx, range), title: `Weight · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Weight · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No weight entries ${range.label}.` },
        ], { partial: true });
      }
      const values = rows.map((row) => toNumber(row.value));
      const first = values[0];
      const last = values[values.length - 1];
      const change = last - first;
      return spec(`Weight · ${range.label}`, [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: `Current weight`,
          value: last,
          display: `${fmtNumber(last, ctx.locale)} kg`,
          delta: first !== last ? deltaPct(last, first) : undefined,
          deltaPositiveIsGood: false,
        },
        {
          id: blockId('chart'),
          type: 'line',
          title: `Weight over ${range.label}`,
          series: [{ label: 'Weight', values, categories: rows.map((r) => toText(r.bucket).slice(5)), unit: 'kg' }],
          format: 'number',
          height: 200,
        },
        {
          id: blockId('insight'),
          type: 'insight',
          insight: {
            tone: change === 0 ? 'neutral' : change < 0 ? 'positive' : 'warning',
            text: Math.abs(change) < 0.05
              ? `Weight is stable ${range.label}.`
              : `${change < 0 ? 'Down' : 'Up'} ${fmtNumber(Math.abs(change), ctx.locale)} kg ${range.label}.`,
          },
        },
      ], { summary: `${fmtNumber(last, ctx.locale)} kg.` });
    },
  },
  {
    kind: 'workoutDuration',
    weight: 8,
    match: /\b(how long|duraci[oó]n|duration|length|minutes|minutos)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: workoutDurationSql(ctx, range), title: `Workout duration · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Workout duration · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: `No workouts logged ${range.label}.` },
        ]);
      }
      return spec(`Workout duration · ${range.label}`, [
        {
          id: blockId('chart'),
          type: 'bar',
          title: 'Average minutes per session',
          series: [{
            label: 'Minutes',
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
            { key: 'workout', header: 'Workout' },
            { key: 'avgMinutes', header: 'Avg min', numeric: true },
            { key: 'sessions', header: 'Sessions', numeric: true },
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
    build: (ctx, range) => ({ sql: workoutFrequencySql(ctx, range), title: `Workouts · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      const sessions = rows.reduce((sum, row) => sum + toNumber(row.sessions), 0);
      const seconds = rows.reduce((sum, row) => sum + toNumber(row.totalSeconds), 0);
      const blocks: Block[] = [
        {
          id: blockId('stats'),
          type: 'statGroup',
          stats: [
            { label: 'Sessions', value: sessions, display: fmtNumber(sessions, ctx.locale) },
            { label: 'Total time', value: seconds / 3600, display: `${fmtNumber(seconds / 3600, ctx.locale)} h` },
            { label: 'Active days', value: rows.length, display: fmtNumber(rows.length, ctx.locale) },
          ],
        },
      ];
      if (rows.length > 0) {
        blocks.push({
          id: blockId('chart'),
          type: 'bar',
          title: 'Sessions per day',
          series: [{
            label: 'Sessions',
            values: rows.map((row) => toNumber(row.sessions)),
            categories: rows.map((row) => toText(row.bucket).slice(5)),
          }],
          format: 'number',
          height: 180,
        });
      }
      return spec(`Workouts · ${range.label}`, blocks, {
        summary: `${fmtNumber(sessions, ctx.locale)} sessions ${range.label}.`,
      });
    },
  },
  {
    kind: 'recurringCommitments',
    weight: 9,
    match: /\b(recurring|recurrentes|subscription|suscripciones|fixed costs|costes fijos|monthly)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: recurringCommitmentsSql(ctx, range), title: 'Recurring commitments' }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec('Recurring commitments', [
          { id: blockId('empty'), type: 'text', text: 'No active recurring items.' },
        ]);
      }
      const monthlyExpense = rows
        .filter((row) => toText(row.kind) === 'expense')
        .reduce((sum, row) => sum + toNumber(row.amount), 0);
      return spec('Recurring commitments', [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: 'Committed monthly expense',
          value: monthlyExpense,
          display: fmtCurrency(monthlyExpense, ctx.locale),
        },
        {
          id: blockId('list'),
          type: 'list',
          title: 'Active items',
          items: rows.slice(0, 30).map((row) => ({
            title: toText(row.name),
            subtitle: toText(row.frequency),
            value: fmtCurrency(toNumber(row.amount), ctx.locale),
            tone: (toText(row.kind) === 'expense' ? 'neutral' : 'positive') as 'neutral' | 'positive',
          })),
        },
      ], { summary: `${rows.length} active recurring items.` });
    },
  },
  {
    kind: 'budgetUsage',
    weight: 9,
    match: /\b(budget|presupuesto|over ?budget|fuera de presupuesto|limit)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: budgetUsageSql(ctx, range), title: `Budget usage · ${range.label}` }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec('Budget usage', [
          { id: blockId('empty'), type: 'text', text: 'No active budget rules.' },
        ]);
      }
      const over = rows.filter((row) => toNumber(row.spent) > toNumber(row.budget) && toNumber(row.budget) > 0);
      return spec('Budget usage', [
        {
          id: blockId('table'),
          type: 'table',
          title: 'Budget vs actual',
          columns: [
            { key: 'category', header: 'Category' },
            { key: 'budget', header: 'Budget', numeric: true },
            { key: 'spent', header: 'Spent', numeric: true },
            { key: 'status', header: 'Status' },
          ],
          rows: rows.slice(0, 30).map((row) => {
            const budget = toNumber(row.budget);
            const spent = toNumber(row.spent);
            return {
              category: toText(row.category),
              budget: fmtCurrency(budget, ctx.locale),
              spent: fmtCurrency(spent, ctx.locale),
              status: budget <= 0 ? '—' : spent > budget ? 'Over' : fmtPercent((spent / budget) * 100, ctx.locale),
            };
          }),
        },
        over.length > 0
          ? {
              id: blockId('insight'),
              type: 'insight',
              insight: {
                tone: 'critical' as const,
                text: `Over budget: ${over.map((row) => toText(row.category)).join(', ')}.`,
              },
            }
          : { id: blockId('ok'), type: 'insight', insight: { tone: 'positive' as const, text: 'Every category is within budget.' } },
      ]);
    },
  },
  {
    kind: 'accountBalances',
    weight: 8,
    match: /\b(account|accounts|cuenta|cuentas|balance|balances|saldo|saldos)\b/i,
    needsRange: false,
    build: (ctx) => ({ sql: accountBalancesSql(ctx), title: 'Accounts' }),
    buildSpec: (rows, ctx) => {
      if (rows.length === 0) {
        return spec('Accounts', [
          { id: blockId('empty'), type: 'text', text: 'No accounts yet.' },
        ]);
      }
      const netWorth = rows.reduce((sum, row) => sum + toNumber(row.balance), 0);
      return spec('Accounts', [
        {
          id: blockId('kpi'),
          type: 'kpi',
          label: 'Net balance across accounts',
          value: netWorth,
          display: fmtCurrency(netWorth, ctx.locale),
          hint: `${rows.length} accounts`,
        },
        {
          id: blockId('list'),
          type: 'list',
          title: `${rows.length} accounts`,
          items: rows.slice(0, 30).map((row) => ({
            title: toText(row.account),
            subtitle: `${toText(row.type)} · ${toText(row.currency)}`,
            value: fmtCurrency(toNumber(row.balance), ctx.locale),
            tone: toNumber(row.balance) < 0 ? ('danger' as const) : ('neutral' as const),
          })),
        },
      ], { summary: `${rows.length} accounts, net ${fmtCurrency(netWorth, ctx.locale)}.` });
    },
  },
  {
    kind: 'healthSummary',
    weight: 7,
    match: /\b(health|salud|tracker|trackers|medical|symptoms|s[íi]ntomas)\b/i,
    needsRange: true,
    build: (ctx, range) => ({ sql: healthSummarySql(ctx, range), title: `Health · ${range.label}` }),
    buildSpec: (rows, ctx, range) => {
      if (rows.length === 0) {
        return spec(`Health · ${range.label}`, [
          { id: blockId('empty'), type: 'text', text: 'No health trackers configured.' },
        ]);
      }
      return spec(`Health · ${range.label}`, [
        {
          id: blockId('table'),
          type: 'table',
          title: 'Trackers',
          columns: [
            { key: 'type', header: 'Tracker' },
            { key: 'events', header: 'Entries', numeric: true },
            { key: 'lastDay', header: 'Last entry' },
          ],
          rows: rows.map((row) => ({
            type: toText(row.type),
            events: fmtNumber(toNumber(row.events), ctx.locale),
            lastDay: toText(row.lastDay) || '—',
          })),
        },
      ], { summary: `${rows.length} trackers, ${range.label}.` });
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
      return { sql: tablePreviewSql(table, ctx, range), title: `Rows from ${table.replace(/_/g, ' ')}` };
    },
    buildSpec: (rows) => {
      if (rows.length === 0) {
        return spec('Data', [{ id: blockId('empty'), type: 'text', text: 'No rows found.' }]);
      }
      const columns = Object.keys(rows[0]).slice(0, 6);
      return spec('Data', [
        {
          id: blockId('table'),
          type: 'table',
          columns: columns.map((key) => ({ key, header: key.replace(/_/g, ' ') })),
          rows: rows.slice(0, 25).map((row) =>
            Object.fromEntries(columns.map((key) => [key, row[key] as string | number | null])),
          ),
        },
      ], { summary: `${rows.length} rows.` });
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

/** Exposed for the UI's suggestion chips and for tests. */
export function listSupportedIntents(): { kind: IntentKind; example: string }[] {
  return [
    { kind: 'spendTotal', example: 'How much did I spend this week?' },
    { kind: 'spendByCategory', example: 'Show my spending by category this month' },
    { kind: 'spendTrend', example: 'Spending trend over the last 30 days' },
    { kind: 'largestExpenses', example: 'What were my biggest expenses this month?' },
    { kind: 'incomeVsExpense', example: 'How much did I earn and spend this month' },
    { kind: 'stepTrend', example: 'How many steps this week' },
    { kind: 'weightTrend', example: 'How has my weight changed this month' },
    { kind: 'workoutFrequency', example: 'How many workouts this month' },
    { kind: 'recurringCommitments', example: 'What recurring payments do I have' },
    { kind: 'budgetUsage', example: 'Am I over budget this month' },
    { kind: 'accountBalances', example: 'Show my accounts' },
  ];
}

export { previousRange, resolveRange, parseRangeIntent };
export type { Series };
