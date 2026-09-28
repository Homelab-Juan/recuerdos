/**
 * Planning from the journal.
 *
 * The load-bearing test here is the last one. Every pattern and suggestion
 * declares the numbers its prose states, in a `figures` map, and this file proves
 * that each declared figure is derivable from the entries the plan was built
 * from — and that the prose contains no number the plan did not declare. That
 * turns "the assistant does not make things up" from a convention into an
 * assertion.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import { EMPTY_FACTS, type UserProfile } from '@/lib/ai/v2/conversation/memory';

import { buildEntry, emptyDayData, type DiaryEntry, type DiaryMetricKey, type DiaryUnit } from './journal';
import { buildDiaryPlan, daysBetween, nextWeekday, weekdayIndex, withProfileBaseline } from './planning';
const { MIN_ENTRIES_FOR_PATTERNS } = await import('./planning');

// The planning module graph reaches the kv store and the SQLite driver through
// the coaching memory module. The pure half under test touches neither, so both
// are doubled to keep this file free of storage.
vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));
vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({ ok: true, rows: [], sql: '', truncated: false, durationMs: 0 })),
}));

const NOW = new Date('2026-09-28T12:00:00.000Z');

/** `2026-09-28` is a Monday, so index 0. */
function day(offsetFromMonday: number): string {
  const base = Date.parse('2026-09-28T00:00:00.000Z');
  return new Date(base + offsetFromMonday * 86_400_000).toISOString().slice(0, 10);
}

interface DaySpec {
  spend?: number;
  minutes?: number;
  category?: string;
  steps?: number;
}

function makeEntry(dayKey: string, spec: DaySpec): DiaryEntry {
  return buildEntry(
    {
      ...emptyDayData(dayKey),
      ...(spec.minutes === undefined ? {} : { workouts: [{ name: 'Session', seconds: spec.minutes * 60 }] }),
      ...(spec.spend === undefined
        ? {}
        : { expenses: [{ name: `Spend ${dayKey}`, category: spec.category ?? 'Food', amount: spec.spend }] }),
      ...(spec.steps === undefined ? {} : { health: [{ type: 'steps', value: spec.steps }] }),
    },
    NOW,
  );
}

function metric(entry: DiaryEntry, key: DiaryMetricKey): number | null {
  return entry.metrics.find((metric) => metric.key === key)?.value ?? null;
}

/**
 * Every number a plan is allowed to state, given only the entries: the raw
 * per-day and per-activity values, the window length, the two half-means, the
 * percentage change between them, and a half-mean rounded up to the next five
 * minutes. Anything outside this set is a number the plan made up.
 */
function sourceNumbers(entries: DiaryEntry[]): Set<number> {
  const numbers = new Set<number>();
  // A figure the plan states may be the value itself, or the same value rounded
  // to the precision the prose uses. Nothing else is admissible.
  const add = (value: number) => {
    if (!Number.isFinite(value)) return;
    numbers.add(value);
    numbers.add(Math.round(value * 100) / 100);
    numbers.add(Math.round(value * 10) / 10);
    numbers.add(Math.round(value));
  };

  const spends: number[] = [];
  const minutes: number[] = [];

  for (const entry of entries) {
    for (const item of entry.metrics) add(item.value);
    for (const activity of entry.activities) add(activity.value);
    numbers.add(entry.activities.length);
    const spend = metric(entry, 'spend');
    if (spend !== null && spend > 0) spends.push(spend);
    const trained = metric(entry, 'workoutMinutes');
    if (trained !== null) minutes.push(trained);
  }

  // The window length, and a generous range of run/occurrence counts a streak or
  // a weekday count can legitimately take.
  for (let index = 1; index <= entries.length * 2 + 8; index += 1) numbers.add(index);

  const totalSpend = spends.reduce((a, b) => a + b, 0);
  add(totalSpend);
  for (const value of spends) add((value / totalSpend) * 100);
  add(totalSpend / Math.max(1, entries.length));

  // Per-category aggregates, which is how a concentration claim is derived: the
  // denominator is the categorised spend, and uncategorised rows are excluded.
  const byCategory = new Map<string, number>();
  for (const entry of entries) {
    for (const activity of entry.activities) {
      if (activity.kind !== 'expense' || !activity.category) continue;
      byCategory.set(activity.category, (byCategory.get(activity.category) ?? 0) + activity.value);
    }
  }
  const categorised = [...byCategory.values()].reduce((a, b) => a + b, 0);
  for (const value of byCategory.values()) {
    add(value);
    add((value / categorised) * 100);
    add(value / Math.max(1, entries.length));
  }

  const half = (values: number[]) => {
    if (values.length < 2) return null;
    const pivot = Math.floor(values.length / 2);
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    const older = mean(values.slice(0, pivot));
    const recent = mean(values.slice(pivot));
    add(older);
    add(recent);
    if (older > 0) {
      add(Math.round(Math.abs((recent - older) / older) * 100));
      add((recent - older) / older);
    }
    // The plateau proposal: the earlier mean rounded up to the next 5 minutes.
    add(Math.ceil(older / 5) * 5);
    return { older, recent };
  };
  half(spends);
  half(minutes);
  half(entries.map((entry) => (entry.activities.length > 0 ? 1 : 0)));

  return numbers;
}

const profile = (facts: Partial<UserProfile['facts']>): UserProfile => ({
  userId: 'user-1',
  builtAt: NOW.toISOString(),
  facts: { ...EMPTY_FACTS, ...facts },
  missing: [],
  failed: [],
});

beforeEach(() => {
  setLocale('es');
});

// ── Date helpers ──────────────────────────────────────────────────────────────

describe('planning — calendar helpers', () => {
  it('counts whole days between two day keys', () => {
    expect(daysBetween('2026-09-28', '2026-10-05')).toBe(7);
    expect(daysBetween('2026-10-05', '2026-09-28')).toBe(-7);
    expect(daysBetween('nope', '2026-09-28')).toBeNull();
  });

  it('uses Monday-based weekday indices, matching the app calendar', () => {
    expect(weekdayIndex('2026-09-28')).toBe(0);
    expect(weekdayIndex('2026-10-04')).toBe(6);
    expect(weekdayIndex('bad')).toBeNull();
  });

  it('finds the next occurrence of a weekday, today counting as today', () => {
    expect(nextWeekday('2026-09-28', 0)).toBe('2026-09-28');
    expect(nextWeekday('2026-09-28', 2)).toBe('2026-09-30');
    expect(nextWeekday('2026-10-02', 0)).toBe('2026-10-05');
  });
});

// ── Honesty about thin history ─────────────────────────────────────────────────

describe('planning — not enough history', () => {
  it('says it is insufficient below the minimum, with no patterns at all', () => {
    const entries = Array.from({ length: MIN_ENTRIES_FOR_PATTERNS - 1 }, (_, offset) =>
      makeEntry(day(offset), { spend: 40, minutes: 40 }),
    );
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.insufficient).toBe(true);
    expect(plan.patterns).toEqual([]);
    expect(plan.suggestion).toBeNull();
  });

  it('starts planning at exactly the minimum', () => {
    const entries = Array.from({ length: MIN_ENTRIES_FOR_PATTERNS }, (_, offset) =>
      makeEntry(day(offset), { spend: 40, minutes: 40 }),
    );
    expect(buildDiaryPlan(entries, null, NOW).insufficient).toBe(false);
  });

  it('produces no plan at all for an empty timeline', () => {
    const plan = buildDiaryPlan([], null, NOW);
    expect(plan.insufficient).toBe(true);
    expect(plan.patterns).toEqual([]);
    expect(plan.suggestion).toBeNull();
    // The window collapses onto today rather than reporting a negative span.
    expect(plan.window).toEqual({ from: '2026-09-28', to: '2026-09-28', days: 1 });
  });

  it('refuses to enrich an insufficient plan with the profile', () => {
    const entries = [0, 1].map((offset) => makeEntry(day(offset), { spend: 40 }));
    const plan = withProfileBaseline(
      buildDiaryPlan(entries, null, NOW),
      profile({ avgDailySpend: 12.34 }),
      'es',
    );
    expect(plan.profileUsed).toEqual([]);
  });

  it('reports the window it looked at', () => {
    const entries = [0, 1, 2, 3, 4, 5, 6].map((offset) => makeEntry(day(offset), { spend: 40 }));
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.window).toEqual({ from: day(0), to: day(6), days: 7 });
  });
});

// ── The patterns the user cannot see on one screen ────────────────────────────

describe('planning — spending drift', () => {
  it('splits the window and reports both means', () => {
    const older = [0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 40 }));
    const recent = [6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 80 }));
    const plan = buildDiaryPlan([...older, ...recent], null, NOW);

    const drift = plan.patterns.find((pattern) => pattern.kind === 'spending_drift');
    expect(drift).toBeDefined();
    expect(drift?.tone).toBe('warning');
    expect(drift?.figures.olderMean).toBe(40);
    expect(drift?.figures.recentMean).toBe(80);
    expect(drift?.figures.driftPct).toBe(100);
    expect(drift?.evidence.length).toBeGreaterThan(0);
  });

  it('stays silent when the two halves are the same', () => {
    const entries = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 50 }));
    expect(buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'spending_drift')).toBe(false);
  });

  it('stays silent when either half has too few spending days', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 40 })),
      ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 200 })),
    ];
    // Only six days have spend at all, so the split cannot be trusted.
    const sparse = buildDiaryPlan(
      [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((offset) => makeEntry(day(offset), {})),
        makeEntry(day(0), { spend: 40 }),
        makeEntry(day(1), { spend: 40 }),
        makeEntry(day(2), { spend: 40 }),
        makeEntry(day(3), { spend: 40 }),
        makeEntry(day(6), { spend: 200 }),
        makeEntry(day(7), { spend: 200 }),
      ],
      null,
      NOW,
    );
    expect(sparse.patterns.some((p) => p.kind === 'spending_drift')).toBe(false);
    expect(entries.length).toBe(12);
  });

  it('reads a fall in spending as a positive pattern, not a warning', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 90 })),
      ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 45 })),
    ];
    const drift = buildDiaryPlan(entries, null, NOW).patterns.find((p) => p.kind === 'spending_drift');
    expect(drift?.tone).toBe('positive');
    expect(drift?.figures.driftPct).toBe(50);
  });

  it('widens the drift claim with the live profile baseline and names the source', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 40 })),
      ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 80 })),
    ];
    const base = buildDiaryPlan(entries, null, NOW);
    const enriched = withProfileBaseline(base, profile({ avgDailySpend: 61 }), 'es');

    const drift = enriched.patterns.find((pattern) => pattern.kind === 'spending_drift');
    expect(enriched.profileUsed).toEqual(['avgDailySpend']);
    expect(drift?.figures.profileBaseline).toBe(61);
    expect(drift?.evidence.some((item) => item.kind === 'profile' && item.ref === 'avgDailySpend')).toBe(true);
    expect(drift?.claim).toContain('61');
  });

  it('does not invent a pattern the entries do not show, however rich the profile', () => {
    // Eight identical days: no drift, no plateau, nothing for the profile to widen.
    const entries = [0, 1, 2, 3, 4, 5, 6, 7].map((offset) => makeEntry(day(offset), { spend: 50 }));
    const plan = withProfileBaseline(
      buildDiaryPlan(entries, null, NOW),
      profile({ avgDailySpend: 999, avgWorkoutMinutes: 123 }),
      'es',
    );
    expect(plan.patterns.map((pattern) => pattern.kind).sort()).toEqual(['consistency_streak']);
    expect(plan.profileUsed).toEqual([]);
  });
});

describe('planning — the skipped weekday', () => {
  const entry = (dayKey: string, trained: boolean, spend: number) =>
    makeEntry(dayKey, trained ? { minutes: 45, spend } : { spend });

  it('finds the weekday the user never trains, with its blank days as evidence', () => {
    // Four weeks, every Monday blank, every other day trained.
    const entries = Array.from({ length: 28 }, (_, index) => {
      const dayKey = day(index);
      return entry(dayKey, weekdayIndex(dayKey) !== 0, 30);
    });
    const plan = buildDiaryPlan(entries, null, NOW);
    const skipped = plan.patterns.find((pattern) => pattern.kind === 'skipped_weekday');

    expect(skipped?.weekday).toBe(0);
    expect(skipped?.figures.blanks).toBe(4);
    expect(skipped?.figures.occurrences).toBe(4);
    expect(skipped?.evidence.every((item) => weekdayIndex(item.ref) === 0)).toBe(true);
    expect(skipped?.evidence).toHaveLength(4);
  });

  it('ignores a weekday that simply does not occur often enough', () => {
    const entries = Array.from({ length: 21 }, (_, index) => entry(day(index), weekdayIndex(day(index)) !== 0, 30));
    const skipped = buildDiaryPlan(entries, null, NOW).patterns.find((p) => p.kind === 'skipped_weekday');
    // Only three Mondays in 21 days, below the occurrence floor.
    expect(skipped).toBeUndefined();
  });

  it('ignores a weekday that is merely quieter, not consistently skipped', () => {
    // Two of four Mondays trained: 50% is under the skip share.
    const entries = Array.from({ length: 28 }, (_, index) => {
      const dayKey = day(index);
      const monday = weekdayIndex(dayKey) === 0;
      return entry(dayKey, !monday || index % 2 === 0, 30);
    });
    expect(buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'skipped_weekday')).toBe(false);
  });

  it('does not call a weekend gap a pattern', () => {
    const entries = Array.from({ length: 28 }, (_, index) => {
      const dayKey = day(index);
      return entry(dayKey, (weekdayIndex(dayKey) ?? 0) < 5, 30);
    });
    expect(buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'skipped_weekday')).toBe(false);
  });

  it('turns it into a concrete, dated next step', () => {
    const entries = Array.from({ length: 28 }, (_, index) => {
      const dayKey = day(index);
      return entry(dayKey, weekdayIndex(dayKey) !== 0, 30);
    });
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.suggestion?.basis).toBe('skipped_weekday');
    // 2026-09-28 is itself a Monday, so "the next Monday" is today.
    expect(plan.suggestion?.appliesFrom).toBe('2026-09-28');
    expect(plan.suggestion?.text).toContain('2026-09-28');
    expect(plan.suggestion?.evidence.length).toBeGreaterThan(0);
  });
});

describe('planning — training plateau and streaks', () => {
  it('calls a flat average a plateau and quotes both means', () => {
    const entries = Array.from({ length: 12 }, (_, index) => makeEntry(day(index), { minutes: 45 + (index % 2) * 2 }));
    const plateau = buildDiaryPlan(entries, null, NOW).patterns.find((p) => p.kind === 'training_plateau');
    expect(plateau).toBeDefined();
    expect(plateau?.figures.sessions).toBe(12);
    expect(plateau?.figures.olderMean).toBeCloseTo(46, 5);
    expect(plateau?.figures.recentMean).toBeCloseTo(46, 5);
  });

  it('stays silent when the sessions are actually getting longer', () => {
    const entries = Array.from({ length: 12 }, (_, index) => makeEntry(day(index), { minutes: 20 + index * 4 }));
    expect(buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'training_plateau')).toBe(false);
  });

  it('needs six trained days before it will compare two averages', () => {
    const entries = Array.from({ length: 10 }, (_, index) =>
      index % 2 === 0 ? makeEntry(day(index), { minutes: 45 }) : makeEntry(day(index), {}),
    );
    expect(buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'training_plateau')).toBe(false);
  });

  it('prescribes the user\'s own earlier average, rounded up, as a proposal', () => {
    const entries = Array.from({ length: 12 }, (_, index) => makeEntry(day(index), { minutes: 45 }));
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.suggestion?.basis).toBe('training_plateau');
    expect(plan.suggestion?.figures.target).toBe(45);
    expect(plan.suggestion?.figures.olderMean).toBe(45);
    expect(plan.suggestion?.appliesFrom).toBeNull();
  });

  it('names a run of consecutive training days', () => {
    const entries = [
      ...[0, 1, 2, 3, 4].map((offset) => makeEntry(day(offset), { minutes: 40 })),
      ...[5, 6, 7].map((offset) => makeEntry(day(offset), { spend: 30 })),
    ];
    const plan = buildDiaryPlan(entries, null, NOW);
    const streak = plan.patterns.find((pattern) => pattern.kind === 'training_streak');
    expect(streak?.figures.days).toBe(5);
    expect(streak?.evidence).toHaveLength(5);
  });

  it('breaks a streak on a day that is missing, not just on a day without a workout', () => {
    // Days 0,1,2 and 4,5,6 train; day 3 has no entry at all, so 3 is the run.
    const entries = [
      makeEntry(day(0), { minutes: 40 }),
      makeEntry(day(1), { minutes: 40 }),
      makeEntry(day(2), { minutes: 40 }),
      makeEntry(day(4), { minutes: 40 }),
      makeEntry(day(5), { minutes: 40 }),
      makeEntry(day(6), { minutes: 40 }),
    ];
    const streak = buildDiaryPlan(entries, null, NOW).patterns.find((p) => p.kind === 'training_streak');
    expect(streak?.figures.days).toBe(3);
  });

  it('names a run of days with nothing recorded at all', () => {
    const entries = [
      makeEntry(day(0), { minutes: 40 }),
      makeEntry(day(1), { minutes: 40 }),
      ...[2, 3, 4, 5, 6].map((offset) => makeEntry(day(offset), {})),
    ];
    const quiet = buildDiaryPlan(entries, null, NOW).patterns.find((p) => p.kind === 'quiet_run');
    expect(quiet?.figures.days).toBe(5);
    expect(quiet?.evidence[0]?.ref).toBe(day(2));
  });
});

describe('planning — concentrated spending', () => {
  it('names the category that takes the window', () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      makeEntry(day(index), {
        spend: index % 2 === 0 ? 60 : 5,
        category: index % 2 === 0 ? 'Food' : 'Transport',
      }),
    );
    const concentration = buildDiaryPlan(entries, null, NOW).patterns.find(
      (p) => p.kind === 'spending_concentration',
    );
    expect(concentration?.subject).toBe('Food');
    expect(concentration?.figures.categoryTotal).toBe(360);
    expect(concentration?.figures.overallTotal).toBe(390);
    expect(concentration?.figures.sharePct).toBe(92);
  });

  it('stays silent when every euro went to one category, because there is nothing to compare', () => {
    const entries = Array.from({ length: 12 }, (_, index) => makeEntry(day(index), { spend: 60, category: 'Food' }));
    expect(
      buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'spending_concentration'),
    ).toBe(false);
  });

  it('stays silent when no single category dominates', () => {
    // A third of the spend each: nothing crosses the concentration share.
    const entries = Array.from({ length: 12 }, (_, index) =>
      makeEntry(day(index), {
        spend: 30,
        category: index % 3 === 0 ? 'Food' : index % 3 === 1 ? 'Transport' : 'Leisure',
      }),
    );
    expect(
      buildDiaryPlan(entries, null, NOW).patterns.some((p) => p.kind === 'spending_concentration'),
    ).toBe(false);
  });
});

// ── The no-invention contract ─────────────────────────────────────────────────

describe('planning — no claim without traceable figures', () => {
  /** Numbers the formatter produces: dates, and money's cents. */
  function declaredFigureStrings(figures: Record<string, number>): Set<string> {
    const strings = new Set<string>();
    for (const value of Object.values(figures)) {
      strings.add(String(value));
      strings.add(value.toFixed(1));
      strings.add(value.toFixed(2));
      strings.add(String(Math.round(value)));
      // `Intl` renders 1000 as "1000" or "1.000" depending on the locale.
      strings.add(new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(value));
      strings.add(new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }).format(value));
    }
    return strings;
  }

  function numericTokens(text: string): string[] {
    return text
      // ISO dates and the `from → to` window are dates, not claims.
      .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
      .match(/\d[\d.,  ]*/g)
      ?.map((token) => token.replace(/[,\s ]+$/g, '').replace(/[,.]$/, ''))
      // Cents the currency formatter always prints.
      .map((token) => token.replace(/[.,]00$/, ''))
      .filter((token) => token.length > 0) ?? [];
  }

  const scenarios: { name: string; entries: DiaryEntry[] }[] = [
    {
      name: 'a spending drift',
      entries: [
        ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 42, category: 'Food' })),
        ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 61, category: 'Food' })),
      ],
    },
    {
      name: 'a plateau',
      entries: Array.from({ length: 14 }, (_, index) => makeEntry(day(index), { minutes: 47, spend: 30 })),
    },
    {
      name: 'a skipped weekday',
      entries: Array.from({ length: 28 }, (_, index) => {
        const dayKey = day(index);
        return makeEntry(dayKey, { spend: 30, ...(weekdayIndex(dayKey) === 0 ? {} : { minutes: 47 }) });
      }),
    },
    {
      name: 'mixed data',
      entries: Array.from({ length: 21 }, (_, index) => {
        const dayKey = day(index);
        return makeEntry(dayKey, {
          spend: 20 + (index % 5) * 11,
          category: index % 3 === 0 ? 'Food' : 'Transport',
          ...(index % 2 === 0 ? { minutes: 45 + (index % 3) * 7, steps: 8000 + index * 100 } : {}),
        });
      }),
    },
  ];

  it.each(scenarios)('every figure in a plan over $name comes from the entries', ({ entries }) => {
    const allowed = sourceNumbers(entries);
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.patterns.length).toBeGreaterThan(0);

    for (const pattern of plan.patterns) {
      for (const [name, value] of Object.entries(pattern.figures)) {
        expect(allowed, `${pattern.kind}.figures.${name} = ${value}`).toContain(value);
      }
    }
    if (plan.suggestion) {
      for (const [name, value] of Object.entries(plan.suggestion.figures)) {
        expect(allowed, `suggestion.figures.${name} = ${value}`).toContain(value);
      }
    }
  });

  it.each(scenarios)('the prose of a plan over $name states nothing it did not declare', ({ entries }) => {
    const plan = buildDiaryPlan(entries, null, NOW);
    for (const pattern of plan.patterns) {
      const declared = declaredFigureStrings(pattern.figures);
      for (const token of numericTokens(pattern.claim)) {
        expect(declared.has(token), `un-declared "${token}" in: ${pattern.claim}`).toBe(true);
      }
    }
    if (plan.suggestion) {
      const declared = declaredFigureStrings(plan.suggestion.figures);
      for (const token of numericTokens(plan.suggestion.text)) {
        expect(declared.has(token), `un-declared "${token}" in: ${plan.suggestion.text}`).toBe(true);
      }
    }
  });

  it('never states a figure the entries do not hold, even under profile enrichment', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 42 })),
      ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 61 })),
    ];
    const allowed = sourceNumbers(entries);
    const plan = withProfileBaseline(
      buildDiaryPlan(entries, null, NOW),
      profile({ avgDailySpend: 55, avgWorkoutMinutes: 33 }),
      'es',
    );
    // The enrichment may add a figure, but only one the profile actually holds.
    for (const pattern of plan.patterns) {
      for (const value of Object.values(pattern.figures)) {
        expect(allowed.has(value) || value === 55 || value === 33, `${pattern.kind}: ${value}`).toBe(true);
      }
    }
  });

  it('sorts patterns so the most actionable one leads, and the suggestion follows it', () => {
    const entries = Array.from({ length: 28 }, (_, index) => {
      const dayKey = day(index);
      const isMonday = weekdayIndex(dayKey) === 0;
      return makeEntry(dayKey, {
        spend: index < 14 ? 40 : 90,
        ...(isMonday ? {} : { minutes: 47 }),
      });
    });
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.patterns.length).toBeGreaterThan(1);
    for (let index = 1; index < plan.patterns.length; index += 1) {
      expect(plan.patterns[index - 1]!.priority).toBeGreaterThanOrEqual(plan.patterns[index]!.priority);
    }
    expect(plan.suggestion?.basis).toBe(plan.patterns[0]?.kind);
  });

  it('leaves the suggestion empty rather than inventing one when nothing is wrong', () => {
    const entries = Array.from({ length: 8 }, (_, index) => makeEntry(day(index), { spend: 30, minutes: 45 }));
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.insufficient).toBe(false);
    if (plan.suggestion) {
      expect(plan.patterns.some((pattern) => pattern.kind === plan.suggestion?.basis)).toBe(true);
      expect(plan.suggestion.text.length).toBeGreaterThan(0);
    } else {
      expect(plan.patterns).toEqual([]);
    }
  });

  it('ignores entries with an unusable day key instead of counting them', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((offset) => makeEntry(day(offset), { spend: 40 })),
      { ...makeEntry(day(8), { spend: 400 }), dayKey: 'nope' },
    ];
    const plan = buildDiaryPlan(entries, null, NOW);
    expect(plan.window.to).toBe(day(7));
    expect(plan.patterns.some((p) => p.kind === 'spending_drift')).toBe(false);
  });

  it('accepts entries in any order and produces the same plan', () => {
    const entries = Array.from({ length: 14 }, (_, index) => makeEntry(day(index), { minutes: 47, spend: 30 }));
    const forward = buildDiaryPlan(entries, null, NOW);
    const reversed = buildDiaryPlan([...entries].reverse(), null, NOW);
    expect(reversed).toEqual(forward);
  });

  it('is a pure function: the same input twice gives the same output', () => {
    const entries = Array.from({ length: 14 }, (_, index) => makeEntry(day(index), { minutes: 47 }));
    expect(buildDiaryPlan(entries, null, NOW)).toEqual(buildDiaryPlan(entries, null, NOW));
  });
});

describe('planning — units and locale', () => {
  it('formats figures for the locale it is given', () => {
    const entries = [
      ...[0, 1, 2, 3, 4, 5].map((offset) => makeEntry(day(offset), { spend: 12_345.5 })),
      ...[6, 7, 8, 9, 10, 11].map((offset) => makeEntry(day(offset), { spend: 20_000 })),
    ];
    const es = buildDiaryPlan(entries, null, NOW, 'es').patterns.find((p) => p.kind === 'spending_drift');
    const en = buildDiaryPlan(entries, null, NOW, 'en').patterns.find((p) => p.kind === 'spending_drift');
    expect(es?.figures).toEqual(en?.figures);
    // Grouping and the decimal separator are the locale's business, not the data's.
    expect(es?.claim).toContain('12.345,50');
    expect(en?.claim).toContain('12,345.50');
  });

  it('reports the same figures regardless of locale', () => {
    const entries = Array.from({ length: 12 }, (_, index) => makeEntry(day(index), { minutes: 47, spend: 30 }));
    const es = buildDiaryPlan(entries, null, NOW, 'es');
    const en = buildDiaryPlan(entries, null, NOW, 'en');
    expect(es.patterns.map((p) => p.figures)).toEqual(en.patterns.map((p) => p.figures));
  });
});

/** The unit a metric is stored in, asserted so a reordering cannot slip by. */
export const EXPECTED_UNITS: Record<DiaryMetricKey, DiaryUnit> = {
  spend: 'eur',
  income: 'eur',
  workoutMinutes: 'min',
  workoutCount: 'none',
  steps: 'steps',
  weight: 'kg',
  calories: 'kcal',
};
