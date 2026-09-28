import { describe, expect, it } from 'vitest';

import { t } from '@/i18n';
import { guardReadQuery } from '../sql/guard';
import { parseViewSpec } from '../viewSpec';
import { planDeterministically, type PlanContext } from './deterministic';
import { parseRangeIntent, previousRange, resolveRange } from './timeWindow';

const NOW = new Date('2026-09-28T12:00:00.000Z'); // a Monday
const ctx: PlanContext = { userId: 'user-1', now: NOW, locale: 'es-ES', question: '' };

/** Mirrors `fmtCurrency`/`fmtPercent` in the planner, so `t()` can be used here. */
const money = (value: number, locale = 'es-ES'): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(value);
const percent = (value: number, locale = 'es-ES'): string =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)}%`;

function plan(question: string) {
  return planDeterministically(question, { ...ctx, question });
}

describe('timeWindow — intent parsing', () => {
  it.each([
    ['how much did I spend today', 'today'],
    ['what did I spend yesterday', 'yesterday'],
    ['this week', 'week'],
    ['last week', 'week'],
    ['esta semana', 'week'],
    ['la semana pasada', 'week'],
    ['this month', 'month'],
    ['last month', 'month'],
    ['el mes pasado', 'month'],
    ['this year', 'year'],
    ['last year', 'year'],
    ['last 7 days', 'lastNDays'],
    ['past 30 days', 'lastNDays'],
    ['all time', 'all'],
  ])('parses %s', (text, expectedKind) => {
    const intent = parseRangeIntent(text);
    expect(intent?.kind).toBe(expectedKind);
  });

  it('returns null when there is no temporal signal', () => {
    expect(parseRangeIntent('show my accounts')).toBeNull();
  });

  it('prefers the specific "last N days" over the generic word "days"', () => {
    expect(parseRangeIntent('in the last 14 days')).toEqual({ kind: 'lastNDays', days: 14 });
  });
});

describe('timeWindow — range resolution', () => {
  it('resolves "this week" to a Monday-based 7-day window', () => {
    const range = resolveRange({ kind: 'week', offsetWeeks: 0 }, NOW);
    expect(range.from).toBe('2026-09-28');
    expect(range.to).toBe('2026-10-05');
  });

  it('resolves "last week" to the preceding window', () => {
    const range = resolveRange({ kind: 'week', offsetWeeks: -1 }, NOW);
    expect(range.from).toBe('2026-09-21');
    expect(range.to).toBe('2026-09-28');
  });

  it('resolves "this month" to a calendar month', () => {
    const range = resolveRange({ kind: 'month', offsetMonths: 0 }, NOW);
    expect(range.from).toBe('2026-09-01');
    expect(range.to).toBe('2026-10-01');
  });

  it('resolves "last month" across a year boundary', () => {
    const jan31 = new Date('2026-01-31T00:00:00.000Z');
    const range = resolveRange({ kind: 'month', offsetMonths: -1 }, jan31);
    expect(range.from).toBe('2025-12-01');
    expect(range.to).toBe('2026-01-01');
  });

  it('resolves an offset month to a whole calendar month', () => {
    // Ranges are month-aligned, so an offset from 31 March lands on 1 April —
    // the clamp in `addMonths` only matters for non-month-aligned bases.
    const mar31 = new Date('2026-03-31T00:00:00.000Z');
    const range = resolveRange({ kind: 'month', offsetMonths: 1 }, mar31);
    expect(range.from).toBe('2026-04-01');
    expect(range.to).toBe('2026-05-01');
  });

  it('resolves a leap-day February without overflowing', () => {
    const feb29 = new Date('2028-02-29T00:00:00.000Z');
    const range = resolveRange({ kind: 'month', offsetMonths: 1 }, feb29);
    expect(range.from).toBe('2028-03-01');
    expect(range.to).toBe('2028-04-01');
  });

  it('resolves "last 7 days" as an inclusive 7-day span ending today', () => {
    const range = resolveRange({ kind: 'lastNDays', days: 7 }, NOW);
    expect(range.from).toBe('2026-09-22');
    expect(range.to).toBe('2026-09-29');
  });

  it('falls back to all-time with no temporal signal', () => {
    const range = resolveRange(null, NOW);
    expect(range.from).toBe('1970-01-01');
    expect(range.label).toBe('all time');
  });

  it('computes an equal-length previous window for deltas', () => {
    const range = resolveRange({ kind: 'week', offsetWeeks: 0 }, NOW);
    const previous = previousRange(range);
    expect(previous?.from).toBe('2026-09-21');
    expect(previous?.to).toBe('2026-09-28');
  });

  it('has no previous window for an all-time range', () => {
    expect(previousRange(resolveRange(null, NOW))).toBeNull();
  });
});

describe('planner — intent routing', () => {
  it.each([
    ['how much did I spend this week', 'spendTotal'],
    ['cuánto he gastado este mes', 'spendTotal'],
    ['show my spending by category', 'spendByCategory'],
    ['spending trend over the last 30 days', 'spendTrend'],
    ['what were my biggest expenses', 'largestExpenses'],
    ['income versus expenses this month', 'incomeVsExpense'],
    ['how many steps this week', 'stepTrend'],
    ['how has my weight changed', 'weightTrend'],
    ['how many workouts this month', 'workoutFrequency'],
    ['what recurring payments do I have', 'recurringCommitments'],
    ['am I over budget', 'budgetUsage'],
    ['show my accounts', 'accountBalances'],
  ])('routes %s to %s', (question, expected) => {
    const result = plan(question);
    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    expect(result.plan.kind).toBe(expected);
  });

  it('prefers a specific intent over a generic one', () => {
    // Contains both "how much" (spendTotal) and "by category" (spendByCategory).
    const result = plan('how much did I spend by category this month');
    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    expect(result.plan.kind).toBe('spendByCategory');
  });

  it('returns no_match for an unrelated question', () => {
    expect(plan('what is the meaning of life').kind).toBe('no_match');
  });
});

describe('planner — generated SQL is always guard-acceptable', () => {
  const questions = [
    'how much did I spend this week',
    'spending by category this month',
    'spending trend last 30 days',
    'biggest expenses this month',
    'income vs expenses this year',
    'steps this week',
    'weight trend this month',
    'workouts this month',
    'workout duration this month',
    'recurring payments',
    'over budget this month',
    'show my accounts',
    'health summary this month',
    'show me my workouts',
    'show transactions',
    'all time spending by category',
  ];

  it.each(questions)('"%s" produces SQL the guard accepts', (question) => {
    const result = plan(question);
    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;

    const guard = guardReadQuery(result.plan.query.sql);
    if (!guard.ok) {
      throw new Error(`guard refused planned SQL for "${question}": ${guard.code} — ${guard.message}\n${result.plan.query.sql}`);
    }
    expect(guard.sql).toMatch(/LIMIT \d+$/i);
  });

  it('scopes every user-scoped query to the current user', () => {
    for (const question of questions) {
      const result = plan(question);
      if (result.kind !== 'matched') continue;
      expect(result.plan.query.sql).toContain('user-1');
    }
  });

  it('embeds the resolved window in the SQL', () => {
    const result = plan('how much did I spend this week');
    if (result.kind !== 'matched') return;
    expect(result.plan.query.sql).toContain("'2026-09-28'");
    expect(result.plan.query.sql).toContain("'2026-10-05'");
  });

  // Regression: health_events.data is a typed union keyed by tracker type, not
  // a single `value` field. Reading only `$.value` made every step and weight
  // view silently return zero while the data was right there.
  it('reads the health value through the union of keys the app actually writes', () => {
    for (const question of ['how many steps this week', 'how has my weight changed this month']) {
      const result = plan(question);
      expect(result.kind).toBe('matched');
      if (result.kind !== 'matched') return;
      const sql = result.plan.query.sql;
      expect(sql).toContain("$.steps");
      expect(sql).toContain("$.weight");
    }
  });

  it('joins budget rules on the Convex-or-rowid key, not the raw integer', () => {
    const result = plan('am I over budget this month');
    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    const sql = result.plan.query.sql;
    expect(sql).toContain('r.user_id');
    expect(sql).toContain('COALESCE(c.convex_id');
    expect(sql).not.toMatch(/\br\.userId\b/);
  });
});

describe('planner — spec building', () => {
  function buildSpecFor(question: string, rows: Record<string, unknown>[]) {
    const result = plan(question);
    if (result.kind !== 'matched') throw new Error('expected a match');
    return result.plan.query.buildSpec(rows, { ...ctx, question });
  }

  it('builds a valid KPI spec for a spend total', () => {
    const spec = buildSpecFor('how much did I spend this week', [{ total: 123.45, count: 3 }]);
    const parsed = parseViewSpec(spec);
    expect(parsed.ok).toBe(true);
    expect(spec.blocks[0]).toMatchObject({ type: 'kpi', value: 123.45 });
  });

  it('builds a valid category-breakdown spec with a share column', () => {
    const spec = buildSpecFor('spending by category this month', [
      { category: 'Rent', total: 900, count: 1 },
      { category: 'Food', total: 300, count: 9 },
    ]);
    expect(parseViewSpec(spec).ok).toBe(true);
    const table = spec.blocks.find((block) => block.type === 'table');
    expect(table).toBeDefined();
    if (table?.type !== 'table') return;
    expect(table.rows[0].share).toBe('75%');
    expect(table.rows[1].share).toBe('25%');
  });

  it('builds a valid trend spec with a peak insight', () => {
    const spec = buildSpecFor('spending trend this week', [
      { bucket: '2026-09-28', total: 10 },
      { bucket: '2026-09-29', total: 90 },
      { bucket: '2026-09-30', total: 20 },
    ]);
    expect(parseViewSpec(spec).ok).toBe(true);
    const insight = spec.blocks.find((block) => block.type === 'insight');
    expect(insight?.type).toBe('insight');
    if (insight?.type !== 'insight') return;
    // 120 total, so the 90 peak is 75% of it and the daily average is 40.
    expect(insight.insight.text).toBe(
      t('ai_gen.spendTrend.insight_peak', {
        day: '2026-09-29',
        amount: money(90),
        share: percent(75),
        average: money(40),
      }),
    );
    expect(insight.insight.text).toContain('2026-09-29');
  });

  it('degrades to an explanatory text block on empty results', () => {
    const spec = buildSpecFor('spending by category this month', []);
    expect(parseViewSpec(spec).ok).toBe(true);
    expect(spec.blocks.every((block) => block.type === 'text')).toBe(true);
  });

  it('never divides by zero when all totals are zero', () => {
    const spec = buildSpecFor('spending by category this month', [
      { category: 'A', total: 0, count: 0 },
    ]);
    expect(parseViewSpec(spec).ok).toBe(true);
    const table = spec.blocks.find((block) => block.type === 'table');
    if (table?.type !== 'table') return;
    expect(table.rows[0].share).toBe('—');
  });

  it('marks an empty health result as partial', () => {
    const spec = buildSpecFor('steps this week', []);
    expect(spec.partial).toBe(true);
  });

  it('builds a weight delta that treats loss as good', () => {
    const spec = buildSpecFor('weight trend this month', [
      { bucket: '2026-09-01', value: 95 },
      { bucket: '2026-09-28', value: 93 },
    ]);
    const kpi = spec.blocks.find((block) => block.type === 'kpi');
    expect(kpi?.type).toBe('kpi');
    if (kpi?.type !== 'kpi') return;
    expect(kpi.deltaPositiveIsGood).toBe(false);
    expect(kpi.delta).toBeLessThan(0);
  });

  it('ignores null and non-numeric values instead of producing NaN', () => {
    const spec = buildSpecFor('spending trend this month', [
      { bucket: '2026-09-01', total: null },
      { bucket: '2026-09-02', total: 'nonsense' },
      { bucket: '2026-09-03', total: 5 },
    ]);
    expect(parseViewSpec(spec).ok).toBe(true);
    const chart = spec.blocks.find((block) => block.type === 'bar');
    if (chart?.type !== 'bar') return;
    for (const value of chart.series[0].values) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });
});
