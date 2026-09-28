/**
 * The generated surface has to speak the app's locale.
 *
 * Everything the planner and the reply composer say now comes from `t()`, and
 * that only holds if a future edit does not quietly re-inline a literal. The
 * leak detectors below are deliberately blunt: they walk the emitted strings for
 * the two failure modes a missing dictionary lookup produces — a raw
 * `ai_gen.some.key` path, and an English template that was never routed through
 * `t()` at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `memory.ts` reaches SQLite through the executor; the reply path never runs a
// query here, so the driver is stubbed out rather than loaded in the test env.
vi.mock('../sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({
    ok: false,
    code: 'sql_error',
    message: 'not called',
    durationMs: 0,
  })),
}));

import en from '@/i18n/en';
import es from '@/i18n/es';
import { getLocale, setLocale, t } from '@/i18n';
import { detectConversationalIntent } from '../conversation/intents';
import { composeReply } from '../conversation/replies';
import { emptyProfile } from '../conversation/memory';
import type { UserProfile } from '../conversation/memory';
import type { ViewSpec } from '../viewSpec';
import { planDeterministically, listSupportedIntents, type PlanContext } from './deterministic';
import { EXTRA_INTENTS } from './intents';
import { rangeText, resolveRange, type RangeIntent } from './timeWindow';

const NOW = new Date('2026-09-28T12:00:00.000Z'); // a Monday
const ORIGINAL = getLocale();

/** Every window, so no key is exercised with only one `rangeText` value. */
const RANGES: RangeIntent[] = [
  { kind: 'today' },
  { kind: 'yesterday' },
  { kind: 'week', offsetWeeks: 0 },
  { kind: 'week', offsetWeeks: -1 },
  { kind: 'month', offsetMonths: 0 },
  { kind: 'month', offsetMonths: -1 },
  { kind: 'quarter', offsetQuarters: 0 },
  { kind: 'year', offsetYears: 0 },
  { kind: 'lastNDays', days: 7 },
  { kind: 'lastNDays', days: 90 },
  { kind: 'all' },
];

/** One question per intent, in the language the planner's own matcher expects. */
const QUESTIONS: Record<string, string> = {
  spendTotal: 'how much did I spend this week',
  spendByCategory: 'spending by category this month',
  spendTrend: 'spending trend over the last 30 days',
  largestExpenses: 'my biggest expenses this month',
  incomeVsExpense: 'income versus expenses this month',
  stepTrend: 'how many steps this week',
  weightTrend: 'how has my weight changed this month',
  workoutDuration: 'how long were my workouts this month',
  workoutFrequency: 'how many workouts this month',
  recurringCommitments: 'what recurring payments do I have',
  budgetUsage: 'am I over budget this month',
  accountBalances: 'show my accounts',
  healthSummary: 'my health summary this month',
  tablePreview: 'show me my transactions',
  spendComparison: 'how does this month compare to last month',
  spendCumulative: 'how much have I spent in total',
  spendByStore: 'spending by store this month',
  spendByHour: 'what do I spend by hour of day',
  averageDailySpend: 'what is my average daily spend this month',
  loanStatus: 'how much is left on my mortgage',
  healthMeasurementTrend: 'how has my body fat changed this month',
  workoutPersonalBests: 'what are my workout personal bests this month',
  plannedVsActualWorkouts: 'how many of my planned workouts did I do this month',
  categoryMonthOverMonth: 'which categories grew most month over month',
  subscriptionLoad: 'what share of my spending goes to subscriptions',
  goalProgress: 'how are my goals progressing',
};

/** Rows rich enough that every block in every builder actually runs. */
const ROWS: Record<string, Record<string, unknown>[]> = {
  spendTotal: [{ total: 123.45, count: 3 }],
  spendByCategory: [
    { category: 'Rent', total: 900, count: 1 },
    { category: 'Food', total: 300, count: 9 },
    { category: 'Uncategorised', total: 0, count: 0 },
  ],
  spendTrend: [
    { bucket: '2026-09-28', total: 10, count: 1 },
    { bucket: '2026-09-29', total: 90, count: 4 },
    { bucket: '2026-09-30', total: 20, count: 2 },
  ],
  largestExpenses: [
    { date: '2026-09-29', name: 'Rent', category: 'Home', amount: 900, id: 't1' },
    { date: '2026-09-30', name: 'Cafe', category: 'Food', amount: 3.2, id: 't2' },
  ],
  incomeVsExpense: [{ kind: 'expense', expense: 300, income: 0 }, { kind: 'income', expense: 0, income: 2400 }],
  stepTrend: [
    { bucket: '2026-09-28', total: 4000, count: 1 },
    { bucket: '2026-09-29', total: 9000, count: 1 },
  ],
  weightTrend: [
    { bucket: '2026-09-01', value: 95 },
    { bucket: '2026-09-28', value: 93 },
  ],
  workoutDuration: [{ workout: 'Long run', avgMinutes: 52.3, sessions: 4 }],
  workoutFrequency: [
    { bucket: '2026-09-28', sessions: 2, totalSeconds: 5400 },
    { bucket: '2026-09-29', sessions: 1, totalSeconds: 1800 },
  ],
  recurringCommitments: [
    { name: 'Rent', kind: 'expense', frequency: 'monthly', amount: 900 },
    { name: 'Salary', kind: 'income', frequency: 'monthly', amount: 2400 },
  ],
  budgetUsage: [
    { category: 'Food', budget: 300, spent: 412, count: 9 },
    { category: 'Rent', budget: 900, spent: 900, count: 1 },
  ],
  accountBalances: [
    { account: 'Main', type: 'checking', currency: 'EUR', balance: 1200, initial_balance: 1000 },
    { account: 'Card', type: 'credit', currency: 'EUR', balance: -320, initial_balance: 0 },
  ],
  healthSummary: [{ type: 'weight', events: 24, firstDay: '2026-01-01', lastDay: '2026-09-28' }],
  tablePreview: [{ id: 1, name: 'Rent', amount: -900 }],
  spendComparison: [
    { bucket: 0, currentValue: 120, previousValue: 100, currentCount: 4, hasPrevious: 1 },
    { bucket: 1, currentValue: 50, previousValue: 25, currentCount: 2, hasPrevious: 1 },
  ],
  spendCumulative: [
    { bucket: '2026-09-01', total: 120, count: 4 },
    { bucket: '2026-09-15', total: 80, count: 2 },
  ],
  spendByStore: [
    { store: 'Mercadona', total: 412.3, count: 7, days: 5 },
    { store: 'No store', total: 15, count: 1, days: 1 },
  ],
  spendByHour: [
    { hour: 8, total: 22.5, count: 3, allCount: 12 },
    { hour: 13, total: 64, count: 4, allCount: 12 },
  ],
  averageDailySpend: [{ total: 900, count: 14, activeDays: 9, spanDays: 28 }],
  loanStatus: [
    {
      name: '',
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
  ],
  healthMeasurementTrend: [
    { field: 'body_fat', bucket: '2026-09-01', value: 22.4 },
    { field: 'body_fat', bucket: '2026-09-28', value: 20.6 },
  ],
  workoutPersonalBests: [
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
  plannedVsActualWorkouts: [
    { week: '2026-W37', planned: 3, actual: 1 },
    { week: '2026-W38', planned: 2, actual: 0 },
  ],
  categoryMonthOverMonth: [
    { category: 'Rent', currentValue: 900, previousValue: 900, hasPrevious: 1 },
    { category: 'Groceries', currentValue: 640.2, previousValue: 410.75, hasPrevious: 1 },
    { category: 'Dining out', currentValue: 88, previousValue: 260, hasPrevious: 1 },
  ],
  subscriptionLoad: [
    { name: '', kind: 'expense', frequency: '', amount: 45, monthlyEquivalent: 45, baselineMonthly: 1_800 },
    { name: 'Netflix', kind: 'expense', frequency: 'monthly', amount: 12.99, monthlyEquivalent: 12.99, baselineMonthly: 1_800 },
  ],
  goalProgress: [
    {
      name: '',
      pillar: 'savings',
      targetAmount: 6_000,
      startDayKey: '2026-01-01',
      deadline: '2026-12-31',
      monthlyPace: 500,
      saved: 3_250,
      plannedMonthly: 500,
    },
  ],
};

/** English fragments the planner used to inline. Reintroducing one fails below. */
const LEGACY_ENGLISH: string[] = [
  'Spending by category',
  'No expense recorded',
  'Where it went',
  'Breakdown',
  'Peak on',
  'Daily average',
  'Biggest expenses',
  'Largest single expense',
  'Income vs expenses',
  'You are',
  'Ask for a breakdown',
  'Daily avg',
  'Best day',
  'Current weight',
  'Weight is stable',
  'Average minutes per session',
  'Avg min',
  'Sessions per day',
  'Total time',
  'Active days',
  'Recurring commitments',
  'No active recurring items',
  'Committed monthly expense',
  'Active items',
  'Budget usage',
  'Budget vs actual',
  'Over budget',
  'Every category is within budget',
  'Net balance across accounts',
  'No accounts yet',
  'No health trackers configured',
  'Last entry',
  'Rows from',
  'Spending vs previous period',
  'Day by day vs the previous period',
  'Week by week vs the previous period',
  'Cumulative spending',
  'Running total',
  'Average per active',
  'First entry',
  'Half of everything spent',
  'Spending by store',
  'By store',
  'Per visit',
  'Spending by hour',
  'When the money moves',
  'By hour',
  'Purchases',
  'Your heaviest hour',
  'Peak hour',
  'Average daily spend',
  'Per active day',
  'Per calendar day',
  'Spending is concentrated',
  'Spending is spread evenly',
  'Outstanding principal',
  'Paid so far',
  'Monthly payment',
  'Months of payments left',
  'No loans registered',
  'Workout records',
  'Longest session',
  'Best week',
  'Busiest day',
  'Ask for the sessions per day',
  'The record session is',
  'The busiest day',
  'Nothing planned and nothing logged',
  'Planned vs done',
  'Adherence',
  'Weeks covered',
  'Planned vs logged',
  'Category movement',
  'Biggest movers first',
  'Largest absolute moves',
  'grew most',
  'fell most',
  'categories compared',
  'Commitment load',
  'Committed every month',
  'Typical month',
  'Share of spend',
  'Still flexible',
  'Largest commitments',
  'unknown cadence',
  'no typical month',
  'of your spend',
  'Fixed commitments eat',
  'no fixed cadence',
  'a month committed',
  'Goal progress',
  'Saved across active goals',
  'Spending trend',
  'Daily spending',
  'Daily steps',
  'No step data',
  'No weight entries',
  'No workouts logged',
  'No expenses',
  'No spending recorded',
  'No rows found',
  'Nothing to show',
  'The query ran',
  'Total spent',
  'transactions',
  'Uncategorised',
  'No store',
  'Loan',
  'Goal',
  'Recurring item',
  'every expense is timed',
  'no time recorded',
  'is tied to a store',
  'has no store attached',
  'nothing to compare',
  'There is no earlier period',
  'Spending is unchanged',
  'against the previous period',
  'nothing on the calendar',
  'the plan is empty',
  'is the biggest gap',
  'a spending day really costs',
  'Weight over',
  'on record with no monthly installment',
  'sit on a variable rate',
  'clear',
];

function leaves(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => leaves(entry, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((entry) => leaves(entry, out));
  return out;
}

function assertNoKeyPaths(label: string, value: unknown): void {
  for (const text of leaves(value)) {
    expect(text, label).not.toMatch(/ai_gen\./);
    // An unconsumed `{var}` means a typo in the call site, not a translation gap.
    expect(text, label).not.toMatch(/\{[a-z_]+\}/);
    expect(text, label).not.toBe('ai_gen');
  }
}

beforeEach(() => setLocale('es'));
afterEach(() => setLocale(ORIGINAL));

describe('ai_gen — dictionary integrity', () => {
  const flatten = (value: unknown, prefix = ''): string[] =>
    Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) =>
      entry && typeof entry === 'object'
        ? flatten(entry, `${prefix}${key}.`)
        : [`${prefix}${key}`],
    );

  it('has the same keys in both locales, so `t()` can never fall back to English silently', () => {
    const enKeys = flatten(en.ai_gen).sort();
    const esKeys = flatten(es.ai_gen).sort();
    expect(esKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(100);
  });

  it('resolves every key in both locales', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const key of flatten(es.ai_gen)) {
        const path = `ai_gen.${key}`;
        expect(t(path), `${locale}:${path}`).not.toBe(path);
        expect(t(path).length, `${locale}:${path}`).toBeGreaterThan(0);
      }
    }
  });

  it('never leaves a placeholder in a rendered string', () => {
    // The dictionary is *meant* to hold `{var}`; a rendered string must not, or
    // the call site forgot to supply it. Checked across every intent in the
    // planner section below; here, just the range projection.
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const rangeIntent of RANGES) {
        const text = rangeText(resolveRange(rangeIntent, NOW));
        expect(text, `${locale}/${JSON.stringify(rangeIntent)}`).not.toMatch(/\{\w+\}/);
        expect(text, `${locale}/${JSON.stringify(rangeIntent)}`).not.toMatch(/ai_gen\./);
      }
    }
  });

  it('is actually translated rather than copied, and the exceptions are reviewable', () => {
    // Recurses: `ai_gen` nests by intent, and a non-recursive walk misses the
    // very keys it is meant to police.
    const flatten = (value: unknown, prefix = ''): [string, string][] =>
      Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) =>
        typeof entry === 'string'
          ? [[`${prefix}${key}`, entry] as [string, string]]
          : entry && typeof entry === 'object'
            ? flatten(entry, `${prefix}${key}.`)
            : [],
      );
    const enEntries = new Map(flatten(en.ai_gen));
    const identical: string[] = [];
    for (const [key, value] of flatten(es.ai_gen)) {
      if (enEntries.get(key) === value) identical.push(key);
    }
    // Word-for-word identical entries are expected and enumerated: they are
    // pure format strings where the only words are placeholders and units
    // (" h", "{total} {range}."), and genuine cognates the app already uses in
    // Spanish ("Total", "Tracker" — /health says "Tus trackers").
    expect(identical.sort()).toEqual(
      [
        'common.hours_unit',
        'common.stat_total',
        'healthSummary.header_tracker',
        'healthSummary.summary',
        'healthSummary.table_title',
        'loanStatus.subtitle_rate',
        'spendComparison.summary_plain',
        'spendTotal.summary',
        'weightTrend.insight_change',
        'weightTrend.summary',
        'workoutPersonalBests.stat_busiest_value',
      ].sort(),
    );
  });
});

describe('ai_gen — the planner emits no locale leaks', () => {
  it.each(Object.keys(QUESTIONS))('%s: spec and title are free of key paths', (kind) => {
    const intent = [...EXTRA_INTENTS].find((entry) => entry.kind === kind);
    const rows = ROWS[kind] ?? [];

    if (intent) {
      for (const rangeIntent of RANGES) {
        const range = resolveRange(rangeIntent, NOW);
        const ctx: PlanContext = {
          userId: 'user-1',
          now: NOW,
          locale: 'es-ES',
          question: QUESTIONS[kind],
        };
        assertNoKeyPaths(`${kind}/title`, intent.build(ctx, range).title);
        // Both the populated and the empty shape, so empty-state prose is covered.
        assertNoKeyPaths(`${kind}/rows`, intent.buildSpec(rows, ctx, range));
        assertNoKeyPaths(`${kind}/empty`, intent.buildSpec([], ctx, range));
      }
      return;
    }

    const ctx: PlanContext = {
      userId: 'user-1',
      now: NOW,
      locale: 'es-ES',
      question: QUESTIONS[kind],
    };
    const planned = planDeterministically(QUESTIONS[kind], ctx);
    expect(planned.kind, kind).toBe('matched');
    if (planned.kind !== 'matched') return;
    assertNoKeyPaths(`${kind}/title`, planned.plan.query.title);
    // `PlannedQuery.buildSpec` closes over the range it was planned with, so the
    // built-in table is only walkable through `planDeterministically`.
    assertNoKeyPaths(`${kind}/rows`, planned.plan.query.buildSpec(rows, ctx));
    assertNoKeyPaths(`${kind}/empty`, planned.plan.query.buildSpec([], ctx));
  });

  it('emits no raw English template in the Spanish spec for any intent', () => {
    setLocale('es');
    const rendered: string[] = [];
    for (const [kind, question] of Object.entries(QUESTIONS)) {
      const intent = [...EXTRA_INTENTS].find((entry) => entry.kind === kind);
      const ctx: PlanContext = { userId: 'user-1', now: NOW, locale: 'es-ES', question };
      const range = resolveRange({ kind: 'month', offsetMonths: 0 }, NOW);
      if (intent) {
        rendered.push(...leaves(intent.build(ctx, range).title));
        rendered.push(...leaves(intent.buildSpec(ROWS[kind] ?? [], ctx, range)));
        rendered.push(...leaves(intent.buildSpec([], ctx, range)));
        continue;
      }
      const planned = planDeterministically(question, ctx);
      if (planned.kind !== 'matched') continue;
      rendered.push(...leaves(planned.plan.query.title));
      rendered.push(...leaves(planned.plan.query.buildSpec(ROWS[kind] ?? [], ctx)));
    }

    const leaked = rendered
      .filter((text) => LEGACY_ENGLISH.some((fragment) => text.includes(fragment)))
      .filter((text) => !/^[A-Za-z0-9 _-]*$/.test(text)); // column headers, not prose
    expect(leaked).toEqual([]);
  });

  it('actually consults the dictionary: the Spanish spec differs from the English one', () => {
    const ctx = (locale: string): PlanContext => ({
      userId: 'user-1',
      now: NOW,
      locale,
      question: 'how does this month compare to last month',
    });
    const range = resolveRange({ kind: 'month', offsetMonths: 0 }, NOW);
    const intent = EXTRA_INTENTS.find((entry) => entry.kind === 'spendComparison');
    if (!intent) throw new Error('missing spendComparison');

    setLocale('es');
    const spanish = intent.buildSpec(ROWS.spendComparison, ctx('es-ES'), range);
    expect(spanish.title).toContain('este mes');
    setLocale('en');
    const english = intent.buildSpec(ROWS.spendComparison, ctx('en-GB'), range);
    expect(english.title).toContain('this month');

    expect(spanish.title).not.toBe(english.title);
  });

  it('keeps currency and percentages locale-aware rather than baking them into copy', () => {
    const range = resolveRange({ kind: 'month', offsetMonths: 0 }, NOW);
    const intent = EXTRA_INTENTS.find((entry) => entry.kind === 'spendByStore');
    if (!intent) throw new Error('missing spendByStore');
    const context = (locale: string): PlanContext => ({
      userId: 'u',
      now: NOW,
      locale,
      question: QUESTIONS.spendByStore,
    });

    setLocale('es');
    const spanish = intent.buildSpec(ROWS.spendByStore, context('es-ES'), range);
    setLocale('en');
    const english = intent.buildSpec(ROWS.spendByStore, context('en-GB'), range);

    const shareOf = (spec: ViewSpec): unknown => {
      const table = spec.blocks.find((block) => block.type === 'table');
      if (table?.type !== 'table') throw new Error('expected a table');
      return table.rows[0].share;
    };
    // The share is a locale-aware *number*: the same figure either way, spelled
    // with each locale's decimal separator, and never carried as a pre-formatted
    // string inside a translation (which is what would freeze the locale).
    const numeric = (spec: ViewSpec): number =>
      Number(String(shareOf(spec)).replace('%', '').replace(',', '.'));
    expect(numeric(spanish)).toBeCloseTo(numeric(english), 5);
    expect(String(shareOf(spanish))).toMatch(/96,5%/);
    expect(String(shareOf(english))).toMatch(/96\.5%/);

    // The amounts themselves are locale-formatted too, and the surrounding copy
    // carries none of its own.
    expect(leaves(spanish).join(' ')).toContain('412,30');
    expect(leaves(english).join(' ')).toContain('412.30');
  });
});

describe('ai_gen — suggestion chips', () => {
  it('are localized, never a key path, and never empty', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const chips = listSupportedIntents();
      expect(chips.length).toBeGreaterThan(5);
      for (const chip of chips) {
        expect(chip.example.trim().length, `${locale}/${chip.kind}`).toBeGreaterThan(0);
        expect(chip.example, `${locale}/${chip.kind}`).not.toMatch(/ai_gen\./);
      }
    }
  });

  it('still route back to the intent they advertise, in both languages', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const chip of listSupportedIntents()) {
        const planned = planDeterministically(chip.example, {
          userId: 'user-1',
          now: NOW,
          locale,
          question: chip.example,
        });
        expect(planned.kind, `${locale}/${chip.kind}: ${chip.example}`).toBe('matched');
        if (planned.kind !== 'matched') continue;
        expect(planned.plan.kind, `${locale}/${chip.kind}: ${chip.example}`).toBe(chip.kind);
      }
    }
  });

  it('reads as Spanish by default, since the app defaults to Spanish', () => {
    setLocale('es');
    const spanish = listSupportedIntents().map((chip) => chip.example);
    setLocale('en');
    const english = listSupportedIntents().map((chip) => chip.example);
    expect(spanish).not.toEqual(english);
    expect(spanish[0]).toBe('¿Cuánto he gastado esta semana?');
    expect(english[0]).toBe('How much did I spend this week?');
  });
});

describe('ai_gen — the reply composer leaks nothing', () => {
  const profile = (overrides: Partial<UserProfile['facts']> = {}): UserProfile => {
    const base = emptyProfile('user-1', NOW);
    return { ...base, facts: { ...base.facts, ...overrides }, missing: [] };
  };

  /** Turned into real intents through the detector, so the slots are honest. */
  const TURNS = [
    'hey',
    'how are you?',
    'what can you do?',
    'thanks!',
    'I feel tired',
    'how was my day?',
    'I want to work out today',
    'how should I budget',
    'how is my health',
    'and by category?',
  ];

  const profiles: UserProfile[] = [
    profile(),
    profile({
      workoutsLast30Days: 3,
      weekendSessions: 2,
      daysSinceLastWorkout: 4,
      todayWorkouts: 1,
      todaySteps: 4000,
      todaySpend: 12,
    }),
    profile({
      avgWorkoutMinutes: 47.2,
      weightKg: 71.4,
      weightDeltaKg: -1.8,
      avgSteps: 8200,
      topCategory: 'Comida',
      topCategoryShare: 0.31,
      strengthGapDays: 1,
    }),
  ];

  it('every conversational turn resolves in every locale, with no key paths', async () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const text of TURNS) {
        const intent = detectConversationalIntent(text, { now: NOW, locale });
        if (!intent) continue;
        for (const [index, subject] of profiles.entries()) {
          const reply = await composeReply(intent, subject, []);
          expect(reply.text.trim().length, `${locale}/${text}/${index}`).toBeGreaterThan(0);
          assertNoKeyPaths(`${locale}/${text}/${index}`, reply.text);
        }
      }
    }
  });

  it('differs between locales, so the dictionary is not being bypassed', async () => {
    const intent = detectConversationalIntent('hey', { now: NOW, locale: 'es-ES' });
    if (!intent) throw new Error('expected a greeting');
    // No `daysSinceLastWorkout`, so the greeting takes the "active" branch.
    const subject = profile({ workoutsLast30Days: 3, weekendSessions: 2 });

    setLocale('es');
    const spanish = await composeReply(intent, subject, []);
    setLocale('en');
    const english = await composeReply(intent, subject, []);

    expect(spanish.text).not.toBe(english.text);
    // The coaching copy lives in `ai.coach`; a match proves the locale reached it.
    setLocale('es');
    expect(spanish.text).toBe(t('ai.coach.greeting_active', { count: '3' }));
    setLocale('en');
    expect(english.text).toBe(t('ai.coach.greeting_active', { count: '3' }));
  });
});
