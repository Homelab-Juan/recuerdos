/**
 * The store: round-trip, the rolling window, idempotency by day, and survival of
 * a corrupt blob.
 *
 * The kv store is doubled rather than mocked at the module boundary, so the test
 * exercises the real `getItem`/`setItem` contract — the string round-trip
 * through `JSON.stringify` included, which is where a `Set` or a `Date` in the
 * entry shape would quietly break.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ raw: new Map<string, string>(), writable: true }));

// `./journal` reaches the SQL layer, whose real module opens the SQLite
// driver; doubling it keeps the store test free of a database.
vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({ ok: true, rows: [], sql: '', truncated: false, durationMs: 0 })),
}));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn((key: string) => {
    const value = state.raw.get(key);
    if (value === undefined) return undefined;
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  }),
  setItem: vi.fn((key: string, value: unknown) => {
    if (!state.writable) return false;
    try {
      state.raw.set(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

const { DIARY_STORE_VERSION, MAX_DIARY_ENTRIES, MAX_TOTAL_ENTRY_CHARS, clearDiaryEntries, readDiaryEntries, upsertDiaryEntries, upsertDiaryEntry } =
  await import('./store');
const { buildEntry, emptyDayData } = await import('./journal');

const NOW = new Date('2026-09-28T12:00:00.000Z');
const USER = 'user-1';

function entryFor(dayKey: string, spend: number | null = 10) {
  return buildEntry(
    {
      ...emptyDayData(dayKey),
      ...(spend === null
        ? { workouts: [{ name: 'Gym', seconds: 3_000 }] }
        : { expenses: [{ name: `Spend ${dayKey}`, category: 'Food', amount: spend }] }),
    },
    NOW,
  );
}

/** `count` consecutive day keys ending at `endKey`, oldest first. */
function daysEndingAt(endKey: string, count: number): string[] {
  const end = Date.parse(`${endKey}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, index) =>
    new Date(end - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10),
  );
}

beforeEach(() => {
  state.raw.clear();
  state.writable = true;
});

describe('diary store — round trip', () => {
  it('stores and reads an entry back intact', () => {
    const entry = entryFor('2026-09-28', 42.5);
    const stored = upsertDiaryEntry(entry, USER);

    expect(stored).toHaveLength(1);
    const read = readDiaryEntries(USER);
    expect(read).toHaveLength(1);
    expect(read[0]?.dayKey).toBe('2026-09-28');
    expect(read[0]?.status).toBe(entry.status);
    expect(read[0]?.metrics).toEqual(entry.metrics);
    expect(read[0]?.activities).toEqual(entry.activities);
    expect(read[0]?.summary).toEqual(entry.summary);
  });

  it('returns entries newest day first', () => {
    upsertDiaryEntries([entryFor('2026-09-26'), entryFor('2026-09-28'), entryFor('2026-09-27')], USER);
    expect(readDiaryEntries(USER).map((entry) => entry.dayKey)).toEqual([
      '2026-09-28',
      '2026-09-27',
      '2026-09-26',
    ]);
  });

  it('returns a write in the same order a read would, so a caller cannot show the oldest days', () => {
    upsertDiaryEntries([entryFor('2026-09-26'), entryFor('2026-09-28')], USER);
    const written = upsertDiaryEntry(entryFor('2026-09-27'), USER);
    expect(written.map((entry) => entry.dayKey)).toEqual(['2026-09-28', '2026-09-27', '2026-09-26']);
    expect(upsertDiaryEntries([entryFor('2026-09-25')], USER).map((entry) => entry.dayKey)).toEqual([
      '2026-09-28',
      '2026-09-27',
      '2026-09-26',
      '2026-09-25',
    ]);
  });

  it('keeps users apart', () => {
    upsertDiaryEntry(entryFor('2026-09-28'), USER);
    expect(readDiaryEntries('user-2')).toEqual([]);
  });

  it('never writes SQL or a note body into the blob', () => {
    const entry = buildEntry(
      {
        ...emptyDayData('2026-09-28'),
        expenses: [{ name: 'Cafe', category: 'Food', amount: 4.2 }],
        notes: [
          { id: 'n1', text: 'my knee hurts', kind: 'health', tags: ['knee'], createdAt: '2026-09-28T07:00:00.000Z' },
        ],
      },
      NOW,
    );
    upsertDiaryEntry(entry, USER);

    const blob = [...state.raw.values()].join('');
    expect(blob).not.toMatch(/SELECT/i);
    expect(blob).not.toMatch(/finance_transactions/);
    // The note is referenced, not copied: the text stays in the assistant's own
    // store and is quoted from there when needed.
    expect(blob).toContain('n1');
    expect(blob).not.toContain('my knee hurts');
  });

  it('namespaces its key by user and version', () => {
    upsertDiaryEntry(entryFor('2026-09-28'), USER);
    expect([...state.raw.keys()]).toEqual([`diary.entries.v1:${USER}`]);
    const blob = JSON.parse(state.raw.get(`diary.entries.v1:${USER}`)!) as { v: number };
    expect(blob.v).toBe(DIARY_STORE_VERSION);
  });
});

describe('diary store — idempotency by day', () => {
  it('replaces the day instead of appending a second one', () => {
    upsertDiaryEntry(entryFor('2026-09-28', 10), USER);
    upsertDiaryEntry(entryFor('2026-09-28', 99), USER);

    const read = readDiaryEntries(USER);
    expect(read).toHaveLength(1);
    expect(read[0]?.metrics.find((metric) => metric.key === 'spend')?.value).toBe(99);
  });

  it('is idempotent for a batch too', () => {
    upsertDiaryEntries([entryFor('2026-09-27'), entryFor('2026-09-28')], USER);
    upsertDiaryEntries([entryFor('2026-09-28'), entryFor('2026-09-27')], USER);
    expect(readDiaryEntries(USER)).toHaveLength(2);
  });

  it('leaves other days untouched when one day is re-synthesised', () => {
    upsertDiaryEntries([entryFor('2026-09-26'), entryFor('2026-09-27')], USER);
    upsertDiaryEntry(entryFor('2026-09-27', 55), USER);
    expect(readDiaryEntries(USER).map((entry) => entry.dayKey)).toEqual(['2026-09-27', '2026-09-26']);
  });
});

describe('diary store — the rolling window', () => {
  it(`keeps at most ${MAX_DIARY_ENTRIES} days and evicts the oldest`, () => {
    const days = daysEndingAt('2026-09-28', MAX_DIARY_ENTRIES + 5);
    upsertDiaryEntries(
      days.map((day) => entryFor(day)),
      USER,
    );

    const read = readDiaryEntries(USER);
    expect(read).toHaveLength(MAX_DIARY_ENTRIES);
    expect(read[read.length - 1]?.dayKey).toBe(days[5]);
    expect(read.some((entry) => entry.dayKey === days[4])).toBe(false);
  });

  it('frees a slot when an evicted day is re-added, keeping the window full', () => {
    const days = daysEndingAt('2026-09-28', MAX_DIARY_ENTRIES + 5);
    upsertDiaryEntries(
      days.map((day) => entryFor(day)),
      USER,
    );
    upsertDiaryEntry(entryFor(days[0]!), USER);

    const read = readDiaryEntries(USER);
    expect(read).toHaveLength(MAX_DIARY_ENTRIES);
    expect(read[read.length - 1]?.dayKey).toBe(days[5]);
    expect(read.some((entry) => entry.dayKey === days[0])).toBe(false);
  });

  it('falls back to the byte ceiling when the days themselves are huge', () => {
    // Every entry is padded well past `MAX_TOTAL_ENTRY_CHARS / 4`, so the count
    // limit alone would keep 30 of them but the byte limit cannot.
    const padded = (dayKey: string) => ({
      ...entryFor(dayKey),
      activities: Array.from({ length: 20 }, (_, index) => ({
        kind: 'expense' as const,
        label: `L${index}-${'x'.repeat(2_000)}`,
        value: 1,
        unit: 'eur' as const,
        category: 'Food',
      })),
    });
    const days = daysEndingAt('2026-09-28', 12);
    upsertDiaryEntries(
      days.map((dayKey) => padded(dayKey)),
      USER,
    );

    const read = readDiaryEntries(USER);
    const bytes = read.reduce((total, entry) => total + JSON.stringify(entry).length, 0);
    expect(read.length).toBeLessThan(12);
    expect(bytes).toBeLessThanOrEqual(MAX_TOTAL_ENTRY_CHARS);
    // The newest days are the ones kept.
    expect(read[0]?.dayKey).toBe('2026-09-28');
  });

  it('always keeps the newest day, however large it is', () => {
    const huge = {
      ...entryFor('2026-09-28'),
      activities: Array.from({ length: 20 }, (_, index) => ({
        kind: 'expense' as const,
        label: `L${index}-${'x'.repeat(4_000)}`,
        value: 1,
        unit: 'eur' as const,
        category: 'Food',
      })),
    };
    upsertDiaryEntries([huge, ...daysEndingAt('2026-09-27', 5).map((dayKey) => entryFor(dayKey))], USER);
    expect(readDiaryEntries(USER)[0]?.dayKey).toBe('2026-09-28');
  });

  it('writes nothing extra to storage when a batch is empty', () => {
    upsertDiaryEntry(entryFor('2026-09-28'), USER);
    const before = state.raw.get(`diary.entries.v1:${USER}`);
    upsertDiaryEntries([], USER);
    expect(state.raw.get(`diary.entries.v1:${USER}`)).toBe(before);
  });
});

describe('diary store — empty and corrupt', () => {
  it('reads nothing when the key is absent', () => {
    expect(readDiaryEntries(USER)).toEqual([]);
    expect(readDiaryEntries('')).toEqual([]);
    expect(readDiaryEntries(null)).toEqual([]);
  });

  it('reads nothing from a blob that is not an object', () => {
    for (const blob of ['not json at all', '"a string"', '42', 'null', '[]']) {
      state.raw.set(`diary.entries.v1:${USER}`, blob);
      expect(readDiaryEntries(USER), blob).toEqual([]);
    }
  });

  it('refuses a blob written by a different store version', () => {
    state.raw.set(`diary.entries.v1:${USER}`, JSON.stringify({ v: 99, entries: [entryFor('2026-09-28')] }));
    expect(readDiaryEntries(USER)).toEqual([]);
  });

  it('drops malformed records and keeps the good ones', () => {
    const good = entryFor('2026-09-28');
    state.raw.set(
      `diary.entries.v1:${USER}`,
      JSON.stringify({
        v: 1,
        entries: [null, 'nope', { dayKey: 'not-a-day' }, { ...good, dayKey: '2026-09-20' }, good],
      }),
    );
    expect(readDiaryEntries(USER).map((entry) => entry.dayKey)).toEqual(['2026-09-28', '2026-09-20']);
  });

  it('coerces hostile field values instead of trusting them', () => {
    state.raw.set(
      `diary.entries.v1:${USER}`,
      JSON.stringify({
        v: 1,
        entries: [
          {
            dayKey: '2026-09-28',
            synthesisedAt: 12345,
            status: 'excellent',
            summary: { kind: 'day', minutes: 'lots', spend: null, income: 'oops' },
            metrics: [{ key: 'nope', value: 'NaN', unit: 'furlongs' }, 'not an object'],
            activities: [{ kind: 'nope', label: 42, value: 'x', unit: 'furlongs' }, { label: '' }],
            notes: [{ id: '', kind: 'invented' }, { id: 'n1', kind: 'health', tags: 'nope' }],
            missing: ['nope', 'money'],
            failed: 'money',
          },
        ],
      }),
    );

    const [entry] = readDiaryEntries(USER);
    expect(entry?.status).toBe('empty');
    expect(entry?.summary).toEqual({
      kind: 'day',
      minutes: 0,
      sessions: 0,
      spend: 0,
      expenseCount: 0,
      income: null,
      steps: null,
      weight: null,
      hasNote: false,
    });
    expect(entry?.metrics.every((metric) => metric.key === 'spend' && metric.unit === 'none')).toBe(true);
    // A numeric label is coerced to a string; an empty one is dropped, because a
    // blank activity row has nothing to render.
    expect(entry?.activities).toEqual([
      { kind: 'health', label: '42', value: 0, unit: 'none', category: null },
    ]);
    expect(entry?.notes).toEqual([{ id: 'n1', kind: 'health', tags: [], dayKey: '2026-09-28' }]);
    expect(entry?.missing).toEqual(['notes', 'money']);
    expect(entry?.failed).toEqual([]);
  });

  it('reports a failed write as an empty timeline rather than a lie', () => {
    state.writable = false;
    expect(upsertDiaryEntry(entryFor('2026-09-28'), USER)).toEqual([]);
    expect(upsertDiaryEntries([entryFor('2026-09-28')], USER)).toEqual([]);
    state.writable = true;
  });

  it('refuses to store an entry with no usable day key', () => {
    expect(upsertDiaryEntry({ ...entryFor('2026-09-28'), dayKey: 'nope' }, USER)).toEqual([]);
    expect(readDiaryEntries(USER)).toEqual([]);
  });

  it('clears the timeline', () => {
    upsertDiaryEntry(entryFor('2026-09-28'), USER);
    expect(clearDiaryEntries(USER)).toBe(true);
    expect(readDiaryEntries(USER)).toEqual([]);
  });
});
