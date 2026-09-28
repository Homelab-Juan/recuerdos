/**
 * Entry synthesis.
 *
 * The two halves of `synthesiseEntry` are tested separately on purpose. The
 * queries are asserted against the real guard and the real schema so a
 * snake_case slip is caught here rather than on a device; the interpretation is
 * asserted as a pure function so a day with no data, a partial day and a full
 * day can each be pinned down without a database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { guardReadQuery } from '@/lib/ai/v2/sql/guard';
import { setLocale } from '@/i18n';

const state = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const queries: string[] = [];
  const responses: { match: string; outcome: unknown }[] = [];
  return { store, queries, responses };
});

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn((key: string) => state.store.get(key)),
  setItem: vi.fn((key: string, value: unknown) => {
    state.store.set(key, value);
    return true;
  }),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async (sql: string) => {
    state.queries.push(sql);
    const script = state.responses.find((entry) => sql.includes(entry.match));
    if (!script) {
      return { ok: false, code: 'sql_error', message: 'no script', sql, truncated: false, durationMs: 0 };
    }
    if (typeof script.outcome === 'boolean') {
      return { ok: false, code: 'sql_error', message: 'boom', sql, truncated: false, durationMs: 0 };
    }
    return { ok: true, rows: script.outcome, sql, truncated: false, durationMs: 1 };
  }),
}));

const { DIARY_SQL_MARKERS, MAX_ACTIVITIES, MAX_ENTRY_NOTES, buildEntry, describeEntry, emptyDayData, synthesiseEntry } = await import('./journal');

const NOW = new Date('2026-09-28T12:00:00.000Z');
const TODAY = '2026-09-28';
const USER = 'user-1';

/** Re-scripting the same source replaces it, so a test can start from a default. */
function script(match: string, rows: unknown): void {
  const index = state.responses.findIndex((entry) => entry.match === match);
  const next = { match, outcome: rows };
  if (index === -1) state.responses.push(next);
  else state.responses[index] = next;
}

function fail(match: string): void {
  script(match, true);
}

function scriptNothing(): void {
  script(DIARY_SQL_MARKERS.workouts, []);
  script(DIARY_SQL_MARKERS.money, []);
  script(DIARY_SQL_MARKERS.health, []);
}

/** A boolean outcome means "this query failed", matching the double above. */

beforeEach(() => {
  state.store.clear();
  state.queries.length = 0;
  state.responses.length = 0;
  setLocale('es');
});

// ── Pure synthesis ────────────────────────────────────────────────────────────

describe('buildEntry — a full day', () => {
  it('reads workouts, money and health into one honest entry', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        workouts: [
          { name: 'Gym', seconds: 3_600 },
          { name: 'Walk', seconds: 1_200 },
        ],
        expenses: [
          { name: 'Groceries', category: 'Food', amount: 62.5 },
          { name: 'Cafe', category: 'Food', amount: 4.2 },
        ],
        income: [{ name: 'Salary', amount: 1_200 }],
        health: [
          { type: 'steps', value: 6_000 },
          { type: 'steps', value: 2_400 },
          { type: 'weight', value: 81.2 },
          { type: 'weight', value: 81.4 },
        ],
      },
      NOW,
    );

    expect(entry.dayKey).toBe(TODAY);
    expect(entry.status).toBe('rich');
    expect(entry.synthesisedAt).toBe(NOW.toISOString());

    // 60 + 20 minutes, summed from the raw seconds.
    expect(entry.metrics.find((m) => m.key === 'workoutMinutes')?.value).toBe(80);
    expect(entry.metrics.find((m) => m.key === 'workoutCount')?.value).toBe(2);
    expect(entry.metrics.find((m) => m.key === 'spend')?.value).toBe(66.7);
    expect(entry.metrics.find((m) => m.key === 'income')?.value).toBe(1_200);
    // Steps accumulate; weight is a state, so it averages.
    expect(entry.metrics.find((m) => m.key === 'steps')?.value).toBe(8_400);
    expect(entry.metrics.find((m) => m.key === 'weight')?.value).toBe(81.3);
  });

  it('exposes the individual activities behind the totals', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        workouts: [{ name: 'Gym', seconds: 1_800 }],
        expenses: [{ name: 'Cafe', category: 'Food', amount: 4.2 }],
      },
      NOW,
    );
    expect(entry.activities.map((a) => a.kind).sort()).toEqual(['expense', 'workout']);
    expect(entry.activities.find((a) => a.kind === 'workout')).toEqual({
      kind: 'workout',
      label: 'Gym',
      value: 30,
      unit: 'min',
      category: null,
    });
  });
});

describe('buildEntry — honest about thin days', () => {
  it('marks a day with nothing as empty and invents no metric', () => {
    const entry = buildEntry(emptyDayData(TODAY), NOW);
    expect(entry.status).toBe('empty');
    expect(entry.metrics).toEqual([]);
    expect(entry.activities).toEqual([]);
    expect(entry.notes).toEqual([]);
    expect(entry.summary).toEqual({ kind: 'no_data' });
  });

  it('marks a day with exactly one signal as sparse, not rich', () => {
    const entry = buildEntry(
      { ...emptyDayData(TODAY), workouts: [{ name: 'Run', seconds: 1_800 }] },
      NOW,
    );
    expect(entry.status).toBe('sparse');
    expect(entry.summary).toEqual({ kind: 'workout_only', minutes: 30, sessions: 1, hasNote: false });
  });

  it('treats a day with only spending as sparse too', () => {
    const entry = buildEntry({ ...emptyDayData(TODAY), expenses: [{ name: 'X', category: 'Y', amount: 9 }] }, NOW);
    expect(entry.status).toBe('sparse');
    expect(entry.summary).toMatchObject({ kind: 'spend_only', spend: 9, expenseCount: 1 });
  });

  it('never reports an absent measurement as zero', () => {
    const entry = buildEntry({ ...emptyDayData(TODAY), expenses: [{ name: 'X', category: 'Y', amount: 9 }] }, NOW);
    expect(entry.metrics.map((m) => m.key)).not.toContain('workoutMinutes');
    expect(entry.metrics.map((m) => m.key)).not.toContain('steps');
    expect(entry.summary).not.toMatchObject({ steps: 0 });
  });

  it('omits an income of exactly zero rather than claiming one', () => {
    const entry = buildEntry({ ...emptyDayData(TODAY), income: [{ name: 'Adjuste', amount: 0 }] }, NOW);
    expect(entry.metrics.map((m) => m.key)).not.toContain('income');
  });
});

describe('buildEntry — notes and labelling', () => {
  it('attributes a note to the day it was written and ignores other days', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        workouts: [{ name: 'Gym', seconds: 1_800 }],
        notes: [
          { id: 'n1', text: 'my knee hurts', kind: 'health', tags: ['knee'], createdAt: '2026-09-28T07:00:00.000Z' },
          { id: 'n2', text: 'older', kind: 'free', tags: [], createdAt: '2026-09-20T07:00:00.000Z' },
        ],
      },
      NOW,
    );
    expect(entry.notes.map((n) => n.id)).toEqual(['n1']);
    // A workout plus a disclosure is two signals.
    expect(entry.status).toBe('rich');
    expect(entry.summary).toMatchObject({ hasNote: true });
  });

  it('deduplicates a note that appears twice and caps how many it keeps', () => {
    const notes = Array.from({ length: MAX_ENTRY_NOTES + 3 }, (_, index) => ({
      id: `n${index}`,
      text: `note ${index}`,
      kind: 'free' as const,
      tags: [],
      createdAt: '2026-09-28T07:00:00.000Z',
    }));
    const entry = buildEntry({ ...emptyDayData(TODAY), notes: [...notes, ...notes] }, NOW);
    expect(entry.notes).toHaveLength(MAX_ENTRY_NOTES);
  });

  it('caps the activities it keeps, without changing the day\'s totals', () => {
    const expenses = Array.from({ length: MAX_ACTIVITIES + 7 }, (_, index) => ({
      name: `T${index}`,
      category: 'Food',
      amount: 1,
    }));
    const entry = buildEntry({ ...emptyDayData(TODAY), expenses }, NOW);
    expect(entry.activities).toHaveLength(MAX_ACTIVITIES);
    // The cap is a display bound; the money is the sum of every transaction.
    expect(entry.metrics.find((metric) => metric.key === 'spend')?.value).toBe(expenses.length);
  });

  it('bounds a free-text label and keeps a fallback', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        expenses: [
          { name: 'x'.repeat(400), category: 'Y', amount: 1 },
          { name: '', category: '', amount: 2 },
        ],
      },
      NOW,
    );
    expect(entry.activities[0]?.label.length).toBe(60);
    expect(entry.activities[1]?.label).toBe('expense');
  });

  it('keeps the category beside the label, and null when there is none', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        expenses: [
          { name: 'Mercadona', category: 'Food', amount: 40 },
          { name: 'Cash', category: '', amount: 5 },
        ],
      },
      NOW,
    );
    // The label is what the user recognises; the category is what a pattern can
    // be about, and an uncategorised expense must not become a category.
    expect(entry.activities[0]).toMatchObject({ label: 'Mercadona', category: 'Food' });
    expect(entry.activities[1]).toMatchObject({ label: 'Cash', category: null });
  });

  it('falls back to today when the day key is unusable', () => {
    const entry = buildEntry({ ...emptyDayData('not-a-day') }, NOW);
    expect(entry.dayKey).toBe(TODAY);
  });
});

describe('describeEntry — the prose only states what is in the entry', () => {
  it('says so plainly for an empty day', () => {
    setLocale('en');
    expect(describeEntry(buildEntry(emptyDayData(TODAY), NOW))).toBe('Nothing was recorded this day.');
    setLocale('es');
    expect(describeEntry(buildEntry(emptyDayData(TODAY), NOW))).toBe('No hay nada registrado este día.');
  });

  it('names the figures it actually holds, in the active locale', () => {
    const entry = buildEntry(
      {
        ...emptyDayData(TODAY),
        workouts: [{ name: 'Gym', seconds: 1_800 }],
        expenses: [{ name: 'Cafe', category: 'Food', amount: 4.2 }],
      },
      NOW,
    );
    setLocale('es');
    const es = describeEntry(entry);
    setLocale('en');
    const en = describeEntry(entry);
    expect(es).toContain('30');
    expect(es).toContain('4,20');
    expect(en).toContain('30');
    expect(en).toContain('4.20');
  });

  it('does not mention steps on a day without a steps reading', () => {
    const entry = buildEntry({ ...emptyDayData(TODAY), workouts: [{ name: 'Gym', seconds: 600 }] }, NOW);
    setLocale('en');
    expect(describeEntry(entry)).not.toContain('steps');
  });
});

// ── Guarded reads ─────────────────────────────────────────────────────────────

describe('synthesiseEntry — guarded, user-scoped reads', () => {
  it('assembles an entry from the three queries plus the stored notes', async () => {
    scriptNothing();
    script(DIARY_SQL_MARKERS.workouts, [{ name: 'Gym', seconds: 3_000 }]);
    state.store.set(`ai.coach.notes.v1:${USER}`, [
      { id: 'n1', text: 'my knee hurts', kind: 'health', tags: ['knee'], createdAt: `${TODAY}T08:00:00.000Z` },
    ]);

    const entry = await synthesiseEntry(TODAY, USER, NOW);
    expect(entry.status).toBe('rich');
    expect(entry.metrics.find((m) => m.key === 'workoutMinutes')?.value).toBe(50);
    expect(entry.notes[0]?.id).toBe('n1');
  });

  it('writes one statement per source, all accepted by the guard', async () => {
    scriptNothing();
    await synthesiseEntry(TODAY, USER, NOW);

    expect(state.queries).toHaveLength(3);
    for (const sql of state.queries) {
      const guard = guardReadQuery(sql);
      if (!guard.ok) throw new Error(`guard refused diary SQL: ${guard.code} — ${guard.message}\n${sql}`);
      expect(guard.sql).toMatch(/LIMIT \d+$/i);
      expect(sql).toContain(USER);
      expect(sql).toContain(TODAY);
    }
  });

  it('only reads tables the assistant is allowed to read', async () => {
    scriptNothing();
    await synthesiseEntry(TODAY, USER, NOW);
    for (const sql of state.queries) {
      const guard = guardReadQuery(sql);
      expect(guard.ok).toBe(true);
      if (guard.ok) {
        for (const table of guard.tables) expect(table.startsWith('finance_') || table.startsWith('fitness_') || table.startsWith('health_')).toBe(true);
      }
    }
  });

  it('separates expenses from income by the row kind', async () => {
    scriptNothing();
    script(DIARY_SQL_MARKERS.money, [
      { kind: 'expense', name: 'Cafe', amount: 4.2, category: 'Food' },
      { kind: 'income', name: 'Salary', amount: 900 },
    ]);

    const entry = await synthesiseEntry(TODAY, USER, NOW);
    expect(entry.metrics.find((m) => m.key === 'spend')?.value).toBe(4.2);
    expect(entry.metrics.find((m) => m.key === 'income')?.value).toBe(900);
  });

  it('reads steps out of the step-shaped JSON, not a guessed key', async () => {
    scriptNothing();
    script(DIARY_SQL_MARKERS.health, [{ type: 'steps', value: 7_300 }]);
    const entry = await synthesiseEntry(TODAY, USER, NOW);
    expect(entry.metrics.find((m) => m.key === 'steps')?.value).toBe(7_300);
  });

  it('isolates a failing query and marks the entry partial', async () => {
    scriptNothing();
    fail(DIARY_SQL_MARKERS.money);
    script(DIARY_SQL_MARKERS.workouts, [{ name: 'Gym', seconds: 1_800 }]);

    const entry = await synthesiseEntry(TODAY, USER, NOW);
    expect(entry.failed).toEqual(['money']);
    expect(entry.metrics.map((m) => m.key)).not.toContain('spend');
    // The workout still landed, so the day is not empty.
    expect(entry.status).toBe('sparse');
  });

  it('reports a matched-nothing day as empty, with the fact listed as missing', async () => {
    scriptNothing();
    const entry = await synthesiseEntry(TODAY, USER, NOW);
    expect(entry.status).toBe('empty');
    expect(entry.missing).toEqual(expect.arrayContaining(['workouts', 'money', 'health', 'notes']));
    expect(entry.failed).toEqual([]);
  });

  it('does not query at all for an empty user id', async () => {
    const entry = await synthesiseEntry(TODAY, '', NOW);
    expect(state.queries).toHaveLength(0);
    expect(entry.status).toBe('empty');
    expect(entry.failed).toHaveLength(4);
  });

  it('normalises an unusable day key rather than querying for it', async () => {
    scriptNothing();
    const entry = await synthesiseEntry('nope', USER, NOW);
    expect(entry.dayKey).toBe(TODAY);
    for (const sql of state.queries) expect(sql).toContain(TODAY);
  });
});
