import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Note } from './memory';

import { guardReadQuery } from '../sql/guard';

// ── Hoisted doubles: an in-memory kv store and a scripted SQL layer ───────────

const state = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const queries: string[] = [];
  /** Keyed by a substring of the SQL, so each test declares only what it needs. */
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

vi.mock('../sql/execute', () => ({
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

const {
  MAX_NOTES,
  MAX_NOTE_CHARS,
  buildUserProfile,
  forgetNote,
  hasFact,
  isEmptyProfile,
  noteMatchesTags,
  recallNotes,
  recallNotesByTag,
  rememberNote,
} = await import('./memory');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const NOW = new Date('2026-09-28T12:00:00.000Z');
const TODAY = '2026-09-28';
const USER = 'user-1';

/** A substring unique to each of the six profile queries. */
const Q = {
  workouts: 'duration_seconds AS seconds',
  strength: "LIKE '%gym%'",
  spendByDay: 'SUM(ABS(amount))',
  categories: 'LEFT JOIN finance_categories',
  weight: "t.type = 'weight'",
  steps: "t.type = 'steps'",
} as const;

function script(match: string, rows: unknown[]): void {
  state.responses.push({ match, outcome: rows });
}

function fail(match: string): void {
  state.responses.push({ match, outcome: true });
}

/** A profile with every fact answered, so one can be varied per test. */
function scriptFullData(): void {
  script(Q.workouts, [
    { day: '2026-09-27', name: 'Gym', seconds: 3_600 },
    { day: '2026-09-25', name: 'Run', seconds: 1_800 }, // a Friday
    { day: '2026-09-20', name: 'Walk', seconds: 1_200 }, // a Sunday
  ]);
  script(Q.strength, [{ day: '2026-09-27' }]);
  script(Q.spendByDay, [
    { day: '2026-09-28', total: 40 },
    { day: '2026-09-27', total: 20 },
  ]);
  script(Q.categories, [
    { category: 'Groceries', total: 300 },
    { category: 'Transport', total: 100 },
  ]);
  script(Q.weight, [
    { day: '2026-07-01', value: 95 },
    { day: '2026-09-27', value: 93.4 },
  ]);
  script(Q.steps, [{ day: '2026-09-28', total: 6_240 }]);
}

beforeEach(() => {
  state.store.clear();
  state.queries.length = 0;
  state.responses.length = 0;
  scriptFullData();
});

// ── Profile ───────────────────────────────────────────────────────────────────

describe('memory — profile from guarded queries', () => {
  it('derives the workout pattern', async () => {
    const profile = await buildUserProfile(USER, NOW);
    expect(profile.facts.workoutsLast30Days).toBe(3);
    expect(profile.facts.avgWorkoutMinutes).toBe(36.7);
    expect(profile.facts.daysSinceLastWorkout).toBe(1);
    expect(profile.facts.weekendSessions).toBe(2);
    expect(profile.facts.todayWorkouts).toBe(0);
  });

  it('derives the strength gap from the last strength session', async () => {
    const profile = await buildUserProfile(USER, NOW);
    expect(profile.facts.strengthGapDays).toBe(1);
  });

  it('averages daily spend over the whole window, not over the days that had one', async () => {
    state.responses.length = 0;
    script(Q.workouts, []);
    script(Q.strength, []);
    script(Q.spendByDay, [
      { day: '2026-09-28', total: 60 },
      { day: '2026-09-27', total: 30 },
    ]);
    script(Q.categories, []);
    script(Q.weight, []);
    script(Q.steps, []);

    const profile = await buildUserProfile(USER, NOW);
    // 90 over a 30-day window.
    expect(profile.facts.avgDailySpend).toBe(3);
    expect(profile.facts.todaySpend).toBe(60);
  });

  it('derives the top category and its share', async () => {
    const profile = await buildUserProfile(USER, NOW);
    expect(profile.facts.topCategory).toBe('Groceries');
    expect(profile.facts.topCategoryShare).toBeCloseTo(0.75, 5);
  });

  it('derives the weight trend over the query window', async () => {
    const profile = await buildUserProfile(USER, NOW);
    expect(profile.facts.weightKg).toBe(93.4);
    expect(profile.facts.weightDeltaKg).toBeCloseTo(-1.6, 5);
  });

  it('derives the step average and today\'s steps', async () => {
    const profile = await buildUserProfile(USER, NOW);
    // 6240 steps on one of 14 days.
    expect(profile.facts.avgSteps).toBe(446);
    expect(profile.facts.todaySteps).toBe(6_240);
  });

  it('reports missing facts instead of zero', async () => {
    state.responses.length = 0;
    script(Q.workouts, []);
    script(Q.strength, []);
    script(Q.spendByDay, []);
    script(Q.categories, []);
    script(Q.weight, []);
    script(Q.steps, []);

    const profile = await buildUserProfile(USER, NOW);
    expect(profile.facts.workoutsLast30Days).toBeNull();
    expect(profile.facts.avgDailySpend).toBeNull();
    expect(profile.missing).toContain('strengthGapDays');
    expect(hasFact(profile, 'avgDailySpend')).toBe(false);
    expect(isEmptyProfile(profile)).toBe(true);
  });

  it('isolates a failing query and keeps the rest of the profile', async () => {
    state.responses.length = 0;
    script(Q.workouts, []);
    fail(Q.strength);
    script(Q.spendByDay, [{ day: TODAY, total: 10 }]);
    script(Q.categories, []);
    script(Q.weight, []);
    script(Q.steps, []);

    const profile = await buildUserProfile(USER, NOW);
    expect(profile.failed).toContain('strengthGapDays');
    expect(profile.facts.strengthGapDays).toBeNull();
    // The spend query still produced its facts.
    expect(profile.facts.todaySpend).toBe(10);
  });

  it('returns an empty profile for an empty user id without querying', async () => {
    const profile = await buildUserProfile('', NOW);
    expect(state.queries).toHaveLength(0);
    expect(isEmptyProfile(profile)).toBe(true);
  });

  it('uses one guarded, user-scoped query per fact', async () => {
    await buildUserProfile(USER, NOW);
    expect(state.queries).toHaveLength(6);

    for (const sql of state.queries) {
      const guard = guardReadQuery(sql);
      if (!guard.ok) {
        throw new Error(`guard refused profile SQL: ${guard.code} — ${guard.message}\n${sql}`);
      }
      expect(guard.sql).toMatch(/LIMIT \d+$/i);
      // Interpolated, not parameterised: the guard's scope check needs the text.
      expect(sql).toContain(USER);
    }
  });

  it('windows every query relative to the injected clock', async () => {
    await buildUserProfile(USER, NOW);
    // 30-day window ending on the day itself.
    expect(state.queries.some((sql) => sql.includes("day_key >= '2026-08-30'"))).toBe(true);
    // 14-day window.
    expect(state.queries.some((sql) => sql.includes("day_key >= '2026-09-15'"))).toBe(true);
    // 90-day window.
    expect(state.queries.some((sql) => sql.includes("day_key >= '2026-07-01'"))).toBe(true);
  });
});

// ── Notes ─────────────────────────────────────────────────────────────────────

describe('memory — notes', () => {
  it('stores a note with a timestamp and returns it', async () => {
    const note = await rememberNote(USER, { text: 'my knee hurts', kind: 'health', tags: ['knee'] }, NOW);
    expect(note?.text).toBe('my knee hurts');
    expect(note?.createdAt).toBe(NOW.toISOString());
    expect(note?.id).toBeTruthy();

    const recalled = await recallNotes(USER);
    expect(recalled).toHaveLength(1);
    expect(recalled[0]?.text).toBe('my knee hurts');
  });

  it('is idempotent on repeated text', async () => {
    await rememberNote(USER, { text: 'my knee hurts' }, NOW);
    await rememberNote(USER, { text: 'My Knee Hurts' }, new Date(NOW.getTime() + 1_000));
    expect(await recallNotes(USER)).toHaveLength(1);
  });

  it('returns the most recent notes first', async () => {
    await rememberNote(USER, { text: 'first' }, new Date(NOW.getTime() - 2_000));
    await rememberNote(USER, { text: 'second' }, new Date(NOW.getTime() - 1_000));
    await rememberNote(USER, { text: 'third' }, NOW);
    expect((await recallNotes(USER)).map((note) => note.text)).toEqual(['third', 'second', 'first']);
  });

  it('caps how many notes it keeps, dropping the oldest', async () => {
    for (let index = 0; index < MAX_NOTES + 5; index += 1) {
      await rememberNote(USER, { text: `note ${index}` }, new Date(NOW.getTime() + index));
    }
    const notes = await recallNotes(USER, MAX_NOTES);
    expect(notes).toHaveLength(MAX_NOTES);
    expect(notes.some((note) => note.text === 'note 0')).toBe(false);
    expect(notes[0]?.text).toBe(`note ${MAX_NOTES + 4}`);
  });

  it('caps the length of a single note', async () => {
    const note = await rememberNote(USER, { text: 'a'.repeat(1_000) }, NOW);
    expect(note?.text).toHaveLength(MAX_NOTE_CHARS);
  });

  it('refuses an empty note', async () => {
    expect(await rememberNote(USER, { text: '   ' }, NOW)).toBeNull();
    expect(await recallNotes(USER)).toEqual([]);
  });

  it('honours the recall limit and rejects a nonsense one', async () => {
    for (let index = 0; index < 5; index += 1) {
      await rememberNote(USER, { text: `note ${index}` }, new Date(NOW.getTime() + index));
    }
    expect(await recallNotes(USER, 2)).toHaveLength(2);
    expect(await recallNotes(USER, 0)).toEqual([]);
    expect(await recallNotes(USER, -5)).toEqual([]);
  });

  it('forgets one note and leaves the rest', async () => {
    const first = await rememberNote(USER, { text: 'first' }, NOW);
    await rememberNote(USER, { text: 'second' }, NOW);
    expect(await forgetNote(USER, first!.id)).toBe(true);
    expect((await recallNotes(USER)).map((note) => note.text)).toEqual(['second']);
  });

  it('reports a no-op forget', async () => {
    expect(await forgetNote(USER, 'nope')).toBe(false);
  });

  it('survives corrupt storage', async () => {
    const key = [...state.store.keys()][0] ?? 'ai.coach.notes.v1:user-1';
    state.store.set(key, { not: 'an array' });
    expect(await recallNotes(USER)).toEqual([]);

    state.store.set(key, [{ text: 'no id here' }, { id: 'x', text: 'kept' }]);
    expect((await recallNotes(USER)).map((note) => note.text)).toEqual(['kept']);
  });

  it('keeps users apart', async () => {
    await rememberNote(USER, { text: 'mine' }, NOW);
    expect(await recallNotes('user-2')).toEqual([]);
  });

  it('matches a note by tag through one shared predicate', () => {
    const note: Note = { id: 'n', text: 'knee', kind: 'health', tags: ['knee'], createdAt: NOW.toISOString() };
    expect(noteMatchesTags(note, ['knee', 'tired'])).toBe(true);
    expect(noteMatchesTags(note, ['tired'])).toBe(false);
    expect(noteMatchesTags(note, [])).toBe(false);
  });

  it('finds notes by tag, most recent first', async () => {
    await rememberNote(USER, { text: 'knee', tags: ['knee'] }, new Date(NOW.getTime() - 1_000));
    await rememberNote(USER, { text: 'shoulder', tags: ['shoulder'] }, NOW);
    await rememberNote(USER, { text: 'not health', tags: ['tired'] }, NOW);

    expect((await recallNotesByTag(USER, ['knee'])).map((note) => note.text)).toEqual(['knee']);
    expect(await recallNotesByTag(USER, [])).toEqual([]);
  });
});
