import { describe, expect, it } from 'vitest';

import { t } from '@/i18n';
import { guardReadQuery } from '../sql/guard';
import { parseViewSpec } from '../viewSpec';
import { planDeterministically, type PlanContext } from './deterministic';
import { EXTRA_INTENTS, type ExtraIntent } from './intents';
import { resolveRange, type DateRange, type RangeIntent } from './timeWindow';

const NOW = new Date('2026-09-28T12:00:00.000Z'); // a Monday
const baseCtx: PlanContext = { userId: 'user-1', now: NOW, locale: 'es-ES', question: '' };

type Row = Record<string, unknown>;

type Fixture = {
  kind: string;
  /** A question a person would actually type. */
  english: string;
  spanish: string;
  /** Rows the generated SQL would return for a populated account. */
  rows: Row[];
};

/**
 * One fixture per intent, so a new entry in `EXTRA_INTENTS` without coverage
 * fails this file rather than silently shipping unverified.
 */
const FIXTURES: Fixture[] = [
  {
    kind: 'spendComparison',
    english: 'how does this month compare to last month',
    spanish: 'cómo va este mes comparado con el mes pasado',
    rows: [
      { bucket: 0, currentValue: 42.5, previousValue: 30, currentCount: 3, hasPrevious: 1 },
      { bucket: 1, currentValue: 18, previousValue: 55.25, currentCount: 2, hasPrevious: 1 },
      { bucket: 2, currentValue: 0, previousValue: 0, currentCount: 0, hasPrevious: 1 },
    ],
  },
  {
    kind: 'spendCumulative',
    english: 'how much have I spent in total',
    spanish: 'cuánto he gastado en total',
    rows: [
      { bucket: '2026-08-01', total: 120.5, count: 4 },
      { bucket: '2026-08-15', total: 79.5, count: 2 },
      { bucket: '2026-09-01', total: 300, count: 9 },
    ],
  },
  {
    kind: 'spendByStore',
    english: 'spending by store this month',
    spanish: 'gasto por tienda este mes',
    rows: [
      { store: 'Mercadona', total: 412.3, count: 7, days: 5 },
      { store: 'Farmacia Centro', total: 38.9, count: 2, days: 2 },
      { store: 'No store', total: 15, count: 1, days: 1 },
    ],
  },
  {
    kind: 'spendByHour',
    english: 'what do I spend by hour of day',
    spanish: 'cuánto gasto por hora del día',
    // `allCount` is repeated on every bucket by the query, so a per-row 12 with
    // 9 timed purchases is what catches a spec that sums it instead of reading it.
    rows: [
      { hour: 8, total: 22.5, count: 3, allCount: 12 },
      { hour: 13, total: 64, count: 4, allCount: 12 },
      { hour: 21, total: 10.2, count: 2, allCount: 12 },
    ],
  },
  {
    kind: 'averageDailySpend',
    english: 'what is my average daily spend this month',
    spanish: 'cuál es mi gasto medio por día',
    rows: [{ total: 900, count: 14, activeDays: 9, spanDays: 28 }],
  },
  {
    kind: 'loanStatus',
    english: 'how much is left on my mortgage',
    spanish: 'cuánto me queda de la hipoteca',
    rows: [
      {
        name: 'Mortgage',
        remainingPrincipal: 148_320.55,
        totalPaid: 51_679.45,
        originalPrincipal: 200_000,
        installment: 987.4,
        paymentDay: 12,
        rateType: 'variable',
        termMonths: 300,
        installmentsPaid: 36,
        startDate: '2023-09-12',
        completedAt: null,
        currentRate: 3.15,
      },
      {
        name: 'Car loan',
        remainingPrincipal: 0,
        totalPaid: 9_100,
        originalPrincipal: 9_100,
        installment: 0,
        paymentDay: 5,
        rateType: 'fixed',
        termMonths: 60,
        installmentsPaid: 60,
        startDate: '2020-05-05',
        completedAt: 1_700_000_000_000,
        currentRate: 4.9,
      },
    ],
  },
  {
    kind: 'healthMeasurementTrend',
    english: 'how has my body fat changed this month',
    spanish: 'cómo ha cambiado mi grasa corporal este mes',
    rows: [
      { field: 'body_fat', bucket: '2026-09-01', value: 22.4 },
      { field: 'body_fat', bucket: '2026-09-15', value: 21.1 },
      { field: 'body_fat', bucket: '2026-09-28', value: 20.6 },
    ],
  },
  {
    kind: 'workoutPersonalBests',
    english: 'what are my workout personal bests this month',
    spanish: 'cuáles son mis mejores marcas de entrenamiento',
    rows: [
      {
        sessions: 11,
        activeDays: 8,
        totalSeconds: 24_300,
        longestSeconds: 5_400,
        longestDay: '2026-09-19',
        longestName: 'Long run',
        bestWeekSessions: 4,
        bestWeek: '2026-W38',
        busiestDay: '2026-09-19',
        busiestDaySessions: 2,
      },
    ],
  },
  {
    kind: 'plannedVsActualWorkouts',
    english: 'how many of my planned workouts did I do this month',
    spanish: 'cuántos de mis entrenamientos programados hice este mes',
    rows: [
      { week: '2026-W36', planned: 3, actual: 3 },
      { week: '2026-W37', planned: 3, actual: 1 },
      { week: '2026-W38', planned: 2, actual: 0 },
    ],
  },
  {
    kind: 'categoryMonthOverMonth',
    english: 'which categories grew most month over month',
    spanish: 'qué categorías crecieron más mes a mes',
    rows: [
      { category: 'Rent', currentValue: 900, previousValue: 900, hasPrevious: 1 },
      { category: 'Groceries', currentValue: 640.2, previousValue: 410.75, hasPrevious: 1 },
      { category: 'Dining out', currentValue: 88, previousValue: 260, hasPrevious: 1 },
    ],
  },
  {
    kind: 'subscriptionLoad',
    english: 'what share of my spending goes to subscriptions',
    spanish: 'qué porcentaje de mis gastos son suscripciones',
    rows: [
      { name: 'Gym', kind: 'expense', frequency: 'monthly', amount: 45, monthlyEquivalent: 45, baselineMonthly: 1_800 },
      { name: 'Netflix', kind: 'expense', frequency: 'monthly', amount: 12.99, monthlyEquivalent: 12.99, baselineMonthly: 1_800 },
      { name: 'Salary', kind: 'income', frequency: 'monthly', amount: 2_400, monthlyEquivalent: 2_400, baselineMonthly: 1_800 },
      { name: 'Car insurance', kind: 'expense', frequency: 'yearly', amount: 480, monthlyEquivalent: 40, baselineMonthly: 1_800 },
    ],
  },
  {
    kind: 'goalProgress',
    english: 'how are my goals progressing',
    spanish: 'cómo van mis metas de ahorro',
    rows: [
      {
        name: 'Emergency fund',
        pillar: 'savings',
        targetAmount: 6_000,
        startDayKey: '2026-01-01',
        deadline: '2026-12-31',
        monthlyPace: 500,
        saved: 3_250,
        plannedMonthly: 500,
      },
      {
        name: 'New bike',
        pillar: 'savings',
        targetAmount: 1_200,
        startDayKey: '2026-06-01',
        deadline: '2027-01-31',
        monthlyPace: 150,
        saved: 140,
        plannedMonthly: 150,
      },
    ],
  },
];

const fixtureFor = (kind: string): Fixture => {
  const found = FIXTURES.find((fixture) => fixture.kind === kind);
  if (!found) throw new Error(`no fixture for intent "${kind}"`);
  return found;
};

const intentFor = (kind: string): ExtraIntent => {
  const found = EXTRA_INTENTS.find((intent) => intent.kind === kind);
  if (!found) throw new Error(`EXTRA_INTENTS has no intent "${kind}"`);
  return found;
};

const withQuestion = (question: string): PlanContext => ({ ...baseCtx, question });

/**
 * Mirrors `fmtCurrency`/`fmtNumber` in `intents.ts`, so an expected string can be
 * composed with `t()` and still hold for whatever locale the context carries.
 */
const money = (value: number, locale: string | undefined): string =>
  new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
const decimal = (value: number, locale: string | undefined): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);

/** Every value nulled but the row shape kept, which is what SQLite hands back for an empty column. */
const nullHeavy = (rows: Row[]): Row[] =>
  rows.map((row) => Object.fromEntries(Object.keys(row).map((key) => [key, null])));

/** Numbers replaced by unparseable text: `toNumber` must absorb it, not propagate NaN. */
const hostile = (rows: Row[]): Row[] =>
  rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? 'nonsense' : null]),
    ),
  );

const RANGE_INTENTS: RangeIntent[] = [
  { kind: 'today' },
  { kind: 'week', offsetWeeks: 0 },
  { kind: 'week', offsetWeeks: -1 },
  { kind: 'month', offsetMonths: 0 },
  { kind: 'quarter', offsetQuarters: 0 },
  { kind: 'year', offsetYears: 0 },
  { kind: 'lastNDays', days: 90 },
  { kind: 'all' },
];

const rangeOf = (intent: RangeIntent): DateRange => resolveRange(intent, NOW);

/** The window most fixtures describe. */
const range = rangeOf({ kind: 'month', offsetMonths: 0 });

/** Every numeric leaf in a spec, so a NaN anywhere cannot hide behind a block. */
function nonFinitePaths(value: unknown, path = '$', found: string[] = []): string[] {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) found.push(`${path} = ${String(value)}`);
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => nonFinitePaths(entry, `${path}[${index}]`, found));
    return found;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) nonFinitePaths(entry, `${path}.${key}`, found);
  }
  return found;
}

/**
 * Mirrors `planDeterministically`'s selection loop with `EXTRA_INTENTS` appended,
 * which is how the caller is expected to wire the table in.
 */
function simulatedWinner(question: string): { kind: string; weight: number } {
  const existing = planDeterministically(question, withQuestion(question));
  let best: { kind: string; weight: number } | null =
    existing.kind === 'matched'
      ? { kind: existing.plan.kind, weight: existing.plan.score }
      : null;

  for (const intent of EXTRA_INTENTS) {
    if (!intent.match.test(question)) continue;
    if (best && intent.weight <= best.weight) continue;
    best = { kind: intent.kind, weight: intent.weight };
  }
  return best ?? { kind: 'no_match', weight: -1 };
}

// ── Shape of the table itself ────────────────────────────────────────────────

describe('EXTRA_INTENTS — table shape', () => {
  it('exposes one fixture per intent, so nothing ships untested', () => {
    const fixtureKinds = FIXTURES.map((fixture) => fixture.kind).sort();
    const intentKinds = EXTRA_INTENTS.map((intent) => intent.kind).sort();
    expect(fixtureKinds).toEqual(intentKinds);
  });

  it('has unique kinds and a positive weight on every entry', () => {
    const kinds = EXTRA_INTENTS.map((intent) => intent.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const intent of EXTRA_INTENTS) {
      expect(intent.weight, intent.kind).toBeGreaterThan(0);
      expect(Number.isFinite(intent.weight), intent.kind).toBe(true);
    }
  });

  it('does not collide with a built-in intent kind', () => {
    const builtin = [
      'spendTotal',
      'spendByCategory',
      'spendTrend',
      'incomeVsExpense',
      'largestExpenses',
      'stepTrend',
      'weightTrend',
      'workoutFrequency',
      'workoutDuration',
      'accountBalances',
      'recurringCommitments',
      'budgetUsage',
      'healthSummary',
      'tablePreview',
    ];
    for (const intent of EXTRA_INTENTS) {
      expect(builtin, intent.kind).not.toContain(intent.kind);
    }
  });

  it('never returns an unanchored matcher, which would match every question', () => {
    for (const intent of EXTRA_INTENTS) {
      // Every pattern must demand at least one literal word.
      expect(intent.match.source, intent.kind).toMatch(/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{3,}/);
    }
  });
});

// ── Routing ──────────────────────────────────────────────────────────────────

describe('EXTRA_INTENTS — routing', () => {
  it.each(FIXTURES)('$kind matches its English question', ({ kind, english }) => {
    expect(intentFor(kind).match.test(english)).toBe(true);
  });

  it.each(FIXTURES)('$kind matches its Spanish question', ({ kind, spanish }) => {
    expect(intentFor(kind).match.test(spanish)).toBe(true);
  });

  it.each(FIXTURES)('$kind wins the merged routing for both languages', ({ kind, english, spanish }) => {
    expect(simulatedWinner(english).kind).toBe(kind);
    expect(simulatedWinner(spanish).kind).toBe(kind);
  });

  it.each([
    ['how much did I spend this week', 'spendTotal'],
    ['show me my accounts', 'accountBalances'],
    ['am I over budget this month', 'budgetUsage'],
    ['what recurring payments do I have', 'recurringCommitments'],
    ['spending by category this month', 'spendByCategory'],
    ['spending trend over the last 30 days', 'spendTrend'],
    ['what were my biggest expenses this month', 'largestExpenses'],
    ['how many steps this week', 'stepTrend'],
    ['how has my weight changed this month', 'weightTrend'],
    ['how many workouts this month', 'workoutFrequency'],
    ['how long were my workouts this month', 'workoutDuration'],
    ['income versus expenses this month', 'incomeVsExpense'],
    ['my health summary this month', 'healthSummary'],
    ['show me my transactions', 'tablePreview'],
  ])('leaves "%s" to the built-in %s', (question, expected) => {
    expect(simulatedWinner(question).kind).toBe(expected);
  });

  it('does not match an unrelated question', () => {
    const question = 'what is the meaning of life';
    for (const intent of EXTRA_INTENTS) {
      expect(intent.match.test(question), intent.kind).toBe(false);
    }
    expect(simulatedWinner(question).kind).toBe('no_match');
  });
});

// ── Guard acceptance ─────────────────────────────────────────────────────────

describe('EXTRA_INTENTS — generated SQL is always guard-acceptable', () => {
  it.each(EXTRA_INTENTS.map((intent) => intent.kind))('%s passes the guard on every range', (kind) => {
    const intent = intentFor(kind);
    for (const rangeIntent of RANGE_INTENTS) {
      const range = rangeOf(rangeIntent);
      const context = withQuestion(fixtureFor(kind).english);
      const { sql } = intent.build(context, range);
      const guard = guardReadQuery(sql);
      if (!guard.ok) {
        throw new Error(
          `guard refused ${kind} for ${JSON.stringify(rangeIntent)}: ${guard.code} — ${guard.message}\n${sql}`,
        );
      }
      expect(guard.sql, kind).toMatch(/LIMIT \d+$/i);
      expect(sql, kind).toContain('user-1');
      expect(sql, kind).not.toContain('--');
      expect(sql, kind).not.toContain('/*');
    }
  });

  it.each(EXTRA_INTENTS.map((intent) => intent.kind))('%s only reads allowlisted tables', (kind) => {
    const intent = intentFor(kind);
    const guard = guardReadQuery(intent.build(withQuestion(fixtureFor(kind).english), rangeOf({ kind: 'month', offsetMonths: 0 })).sql);
    expect(guard.ok).toBe(true);
    if (!guard.ok) return;
    for (const table of guard.tables) {
      expect(table, `${kind} reads ${table}`).toMatch(/^[a-z_]+$/);
    }
  });

  it('embeds the resolved window for every ranged intent', () => {
    for (const intent of EXTRA_INTENTS) {
      if (!intent.needsRange) continue;
      const range = rangeOf({ kind: 'month', offsetMonths: 0 });
      const { sql } = intent.build(withQuestion(fixtureFor(intent.kind).english), range);
      expect(sql, intent.kind).toContain(`'${range.from}'`);
      expect(sql, intent.kind).toContain(`'${range.to}'`);
    }
  });

  it('anchors a comparison on the previous period when one exists', () => {
    const range = rangeOf({ kind: 'month', offsetMonths: 0 });
    const { sql } = intentFor('spendComparison').build(withQuestion('compare'), range);
    expect(sql).toContain(`'${range.from}'`);
    expect(sql).toContain(`'2026-08-02'`);
  });

  it('treats an unbounded range as having no previous period', () => {
    const { sql } = intentFor('spendComparison').build(withQuestion('compare'), rangeOf({ kind: 'all' }));
    expect(sql).toContain(`'1970-01-01'`);
  });

  it('produces a non-empty title for every intent on every range', () => {
    for (const intent of EXTRA_INTENTS) {
      for (const rangeIntent of RANGE_INTENTS) {
        const { title, sql } = intent.build(withQuestion(fixtureFor(intent.kind).english), rangeOf(rangeIntent));
        expect(title, intent.kind).not.toBe('');
        expect(sql, intent.kind).not.toBe('');
      }
    }
  });
});

// ── Spec validity ────────────────────────────────────────────────────────────

describe('EXTRA_INTENTS — spec building is total', () => {
  const rowShapes: [string, Row[]][] = [];

  it.each(FIXTURES)('$kind: normal, empty, null-heavy and hostile rows all validate', ({ kind, rows }) => {
    const intent = intentFor(kind);
    const range = rangeOf({ kind: 'month', offsetMonths: 0 });

    for (const [label, shape] of [
      ['normal', rows],
      ['empty', []],
      ['null-heavy', nullHeavy(rows)],
      ['hostile', hostile(rows)],
      ['single', rows.slice(0, 1)],
    ] as [string, Row[]][]) {
      const context = withQuestion(fixtureFor(kind).english);
      const built = intent.buildSpec(shape, context, range);
      const parsed = parseViewSpec(built);
      if (!parsed.ok) {
        throw new Error(`${kind} produced an invalid spec for ${label} rows: ${parsed.issues.join('; ')}`);
      }
      expect(parsed.ok, `${kind}/${label}`).toBe(true);
      expect(built.blocks.length, `${kind}/${label}`).toBeGreaterThan(0);
      expect(built.blocks.length, `${kind}/${label}`).toBeLessThanOrEqual(12);
      expect(nonFinitePaths(built), `${kind}/${label}`).toEqual([]);
      rowShapes.push([label, shape]);
    }
  });

  it.each(FIXTURES)('$kind keeps every block id unique and every string inside its cap', ({ kind, rows }) => {
    const built = intentFor(kind).buildSpec(rows, withQuestion(fixtureFor(kind).english), rangeOf({ kind: 'month', offsetMonths: 0 }));
    const ids = built.blocks.map((block) => block.id);
    expect(new Set(ids).size, kind).toBe(ids.length);
    expect(built.title.length, kind).toBeLessThanOrEqual(140);
    expect(built.summary?.length ?? 0, kind).toBeLessThanOrEqual(400);
    for (const block of built.blocks) {
      expect(block.id.length, kind).toBeLessThanOrEqual(40);
      if (block.type === 'insight') expect(block.insight.text.length, kind).toBeLessThanOrEqual(400);
      if (block.type === 'text') expect(block.text.length, kind).toBeLessThanOrEqual(1200);
      if (block.type === 'table') {
        expect(block.rows.length, kind).toBeLessThanOrEqual(200);
        for (const row of block.rows) {
          for (const cell of Object.values(row)) {
            expect(typeof cell, kind).not.toBe('number');
          }
        }
      }
      if (block.type === 'list') expect(block.items.length, kind).toBeLessThanOrEqual(100);
      for (const series of block.type === 'bar' || block.type === 'line' || block.type === 'donut' ? block.series : []) {
        expect(series.values.length, kind).toBeLessThanOrEqual(400);
        for (const value of series.values) expect(Number.isFinite(value), kind).toBe(true);
        if (series.categories) expect(series.categories.length, kind).toBe(series.values.length);
      }
    }
  });

  it('covered every intent in the total-spec check', () => {
    expect(rowShapes.length).toBeGreaterThan(0);
    for (const intent of EXTRA_INTENTS) {
      expect(FIXTURES.some((fixture) => fixture.kind === intent.kind), intent.kind).toBe(true);
    }
  });
});

// ── No NaN, no Infinity, no division by zero ─────────────────────────────────

describe('EXTRA_INTENTS — degenerate numbers never reach the spec', () => {
  it.each(EXTRA_INTENTS.map((intent) => intent.kind))(
    '%s survives a zero-everything result set',
    (kind) => {
      const intent = intentFor(kind);
      const zeroed = intentFor(kind).buildSpec(
        fixtureFor(kind).rows.map((row) =>
          Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? 0 : value])),
        ),
        withQuestion(fixtureFor(kind).english),
        range,
      );
      expect(parseViewSpec(zeroed).ok, kind).toBe(true);
      expect(nonFinitePaths(zeroed), kind).toEqual([]);
    },
  );

  it('reports no comparison rather than dividing by a zero baseline', () => {
    const built = intentFor('spendComparison').buildSpec(
      [
        { bucket: 0, currentValue: 120, previousValue: 0, currentCount: 2, hasPrevious: 1 },
        { bucket: 1, currentValue: 0, previousValue: 0, currentCount: 0, hasPrevious: 1 },
      ],
      withQuestion('compare this month'),
      range,
    );
    expect(parseViewSpec(built).ok).toBe(true);
    const kpi = built.blocks.find((block) => block.type === 'kpi');
    expect(kpi?.type).toBe('kpi');
    if (kpi?.type !== 'kpi') return;
    expect(kpi.delta).toBeUndefined();
    expect(kpi.deltaPositiveIsGood).toBe(false);
  });

  it('omits the delta when there is no previous period', () => {
    const built = intentFor('spendComparison').buildSpec(
      [{ bucket: 0, currentValue: 90, previousValue: 0, currentCount: 3, hasPrevious: 0 }],
      withQuestion('compare this month'),
      range,
    );
    const kpi = built.blocks.find((block) => block.type === 'kpi');
    if (kpi?.type !== 'kpi') throw new Error('expected a kpi');
    expect(kpi.delta).toBeUndefined();
  });

  it('shows a real delta with the right sign when both periods have spending', () => {
    const built = intentFor('spendComparison').buildSpec(
      [
        { bucket: 0, currentValue: 200, previousValue: 100, currentCount: 4, hasPrevious: 1 },
        { bucket: 1, currentValue: 50, previousValue: 25, currentCount: 2, hasPrevious: 1 },
      ],
      withQuestion('compare this month'),
      range,
    );
    const kpi = built.blocks.find((block) => block.type === 'kpi');
    if (kpi?.type !== 'kpi') throw new Error('expected a kpi');
    expect(kpi.value).toBe(250);
    expect(kpi.delta).toBeCloseTo(100, 6);
    expect(kpi.deltaPositiveIsGood).toBe(false);
  });

  it('guards the commitment share against a zero baseline', () => {
    const built = intentFor('subscriptionLoad').buildSpec(
      [{ name: 'Gym', kind: 'expense', frequency: 'monthly', amount: 45, monthlyEquivalent: 45, baselineMonthly: 0 }],
      withQuestion('share of my spending'),
      range,
    );
    expect(parseViewSpec(built).ok).toBe(true);
    expect(nonFinitePaths(built)).toEqual([]);
    const stats = built.blocks.find((block) => block.type === 'statGroup');
    if (stats?.type !== 'statGroup') throw new Error('expected a statGroup');
    const share = stats.stats.find((stat) => stat.label === t('ai_gen.commitmentLoad.stat_share'));
    expect(share?.display).toBe('—');
  });

  it('averages over active days only, and never over a zero-day window', () => {
    const built = intentFor('averageDailySpend').buildSpec(
      [{ total: 500, count: 5, activeDays: 0, spanDays: 0 }],
      withQuestion('average daily spend'),
      range,
    );
    expect(parseViewSpec(built).ok).toBe(true);
    const kpi = built.blocks.find((block) => block.type === 'kpi');
    if (kpi?.type !== 'kpi') throw new Error('expected a kpi');
    expect(kpi.value).toBe(0);
  });

  it('counts untimed purchases once, not once per hour bucket', () => {
    const fixture = fixtureFor('spendByHour');
    const built = intentFor('spendByHour').buildSpec(fixture.rows, withQuestion(fixture.english), range);
    const insight = built.blocks.find((block) => block.type === 'insight');
    if (insight?.type !== 'insight') throw new Error('expected an insight');
    // 12 expenses exist, 9 carry a time, so exactly 3 are untimed. The whole
    // sentence is rebuilt through `t()` rather than pattern-matched, so the
    // assertion still checks the peak hour and the untimed count, not just that
    // some string came out.
    expect(insight.insight.text).toBe(
      t('ai_gen.spendByHour.insight_untimed', {
        hour: '13:00',
        amount: money(64, baseCtx.locale),
        untimed: decimal(3, baseCtx.locale),
        range: t('ai_gen.range.this_month'),
      }),
    );
    expect(insight.insight.text).toContain(decimal(3, baseCtx.locale));
  });
});

// ── Weight precedence ────────────────────────────────────────────────────────

describe('EXTRA_INTENTS — weights against the built-in table', () => {
  it('beats the generic total and the table preview wherever it is genuinely specific', () => {
    for (const fixture of FIXTURES) {
      const intent = intentFor(fixture.kind);
      for (const question of [fixture.english, fixture.spanish]) {
        const existing = planDeterministically(question, withQuestion(question));
        const existingScore = existing.kind === 'matched' ? existing.plan.score : -1;
        if (existing.kind === 'matched' && existing.plan.kind !== intent.kind) {
          expect(
            intent.weight,
            `${fixture.kind} (${intent.weight}) must out-score ${existing.plan.kind} (${existingScore}) for "${question}"`,
          ).toBeGreaterThan(existingScore);
        }
      }
    }
  });

  it('ties do not steal: an equal weight leaves the built-in owner in place', () => {
    // `spendByCategory` also scores 10, so the comparison intent must exclude
    // category wording outright rather than rely on a tie going its way.
    const intent = intentFor('spendComparison');
    expect(intent.weight).toBe(10);
    expect(intent.match.test('compare my spending by category with last month')).toBe(false);
    expect(simulatedWinner('compare my spending by category with last month').kind).toBe('spendByCategory');
  });

  it('keeps a plain store or hour question away from the category intent', () => {
    expect(simulatedWinner('spending by store this month').kind).toBe('spendByStore');
    expect(simulatedWinner('gasto por hora del día').kind).toBe('spendByHour');
  });

  it('does not claim a trend, a health or a workout-duration question', () => {
    expect(intentFor('averageDailySpend').match.test('spending trend over the last 30 days')).toBe(false);
    expect(intentFor('averageDailySpend').match.test('how has my weight changed this month')).toBe(false);
    expect(intentFor('averageDailySpend').match.test('how many steps this week')).toBe(false);
    expect(intentFor('subscriptionLoad').match.test('what recurring payments do I have')).toBe(false);
    expect(intentFor('plannedVsActualWorkouts').match.test('am I over budget this month')).toBe(false);
    expect(intentFor('healthMeasurementTrend').match.test('my health summary this month')).toBe(false);
  });

  it('orders every entry above the generic fallbacks it is meant to replace', () => {
    const genericFallbacks = { spendTotal: 6, tablePreview: 1 };
    for (const intent of EXTRA_INTENTS) {
      expect(intent.weight, intent.kind).toBeGreaterThan(genericFallbacks.spendTotal);
      expect(intent.weight, intent.kind).toBeGreaterThan(genericFallbacks.tablePreview);
    }
  });

  it('stays at or below the most specific built-in for anything ambiguous', () => {
    // `spendByCategory` (10) owns category breakdowns; the movement intent has
    // to beat it because it is strictly more specific, and no other entry may.
    expect(intentFor('categoryMonthOverMonth').weight).toBeGreaterThan(10);
    for (const intent of EXTRA_INTENTS) {
      if (intent.kind === 'categoryMonthOverMonth') continue;
      expect(intent.weight, intent.kind).toBeLessThanOrEqual(11);
    }
  });
});

// ── Schema fidelity ──────────────────────────────────────────────────────────

describe('EXTRA_INTENTS — SQL matches the physical schema', () => {
  it('never uses the camelCase user column the guard also tolerates', () => {
    for (const intent of EXTRA_INTENTS) {
      const { sql } = intent.build(withQuestion(fixtureFor(intent.kind).english), rangeOf({ kind: 'month', offsetMonths: 0 }));
      expect(sql, intent.kind).not.toMatch(/\buserId\b/);
    }
  });

  it('joins stores and categories on the key the app actually uses, not the integer rowid', () => {
    const window = rangeOf({ kind: 'month', offsetMonths: 0 });
    const store = intentFor('spendByStore').build(withQuestion('by store'), window);
    expect(store.sql).toContain('COALESCE(s.convex_id, CAST(s.id AS TEXT)) = t.store_id');
    expect(store.sql).not.toMatch(/\bs\.id = t\.store_id/);
    const category = intentFor('categoryMonthOverMonth').build(withQuestion('categories that grew'), window);
    expect(category.sql).toContain('COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id');
    expect(category.sql).not.toMatch(/\bc\.id = t\.category_id/);
  });

  it('reads the health payload paths the app actually writes', () => {
    const range = rangeOf({ kind: 'month', offsetMonths: 0 });
    const waist = intentFor('healthMeasurementTrend').build(withQuestion('how has my waist changed'), range);
    expect(waist.sql).toContain("$.waist");
    const pressure = intentFor('healthMeasurementTrend').build(withQuestion('how is my blood pressure'), range);
    expect(pressure.sql).toContain('$.payload.values.systolic');
    expect(pressure.title).toContain(t('ai_gen.measurement.systolic'));
  });

  it('buckets wide windows by month so the chart cannot exceed the row cap', () => {
    const wide = intentFor('spendCumulative').build(withQuestion('in total'), rangeOf({ kind: 'all' }));
    expect(wide.sql).toContain('substr(t.day_key, 1, 7)');
    const narrow = intentFor('spendCumulative').build(withQuestion('in total'), rangeOf({ kind: 'week', offsetWeeks: 0 }));
    expect(narrow.sql).toContain('t.day_key AS bucket');
  });

  it('normalises only the recurring cadences that have a monthly equivalent', () => {
    const { sql } = intentFor('subscriptionLoad').build(withQuestion('share of my spending'), range);
    expect(sql).toContain("WHEN 'monthly' THEN");
    expect(sql).toContain("WHEN 'yearly' THEN");
    expect(sql).toContain('ELSE NULL');
  });
});
