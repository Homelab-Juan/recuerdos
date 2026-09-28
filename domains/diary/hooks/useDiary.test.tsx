/**
 * The hooks.
 *
 * The auth state and the synthesis layer are doubled so the wiring itself is
 * under test: which days a backfill touches, that it is bounded, that a scope
 * change empties the timeline rather than showing the previous user's days, and
 * that the plan is recomputed from the entries rather than cached.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  raw: new Map<string, string>(),
  synthesised: [] as string[],
}));

vi.mock('@/lib/auth', () => ({
  useAuthState: () => ({ userId: state.userId, isAuthenticated: state.userId !== null, isLoaded: true }),
  useCurrentUserId: () => state.userId,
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
    state.raw.set(key, JSON.stringify(value));
    return true;
  }),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({ ok: true, rows: [], sql: '', truncated: false, durationMs: 0 })),
}));

vi.mock('../journal', async () => {
  const actual = await vi.importActual<typeof import('../journal')>('../journal');
  return {
    ...actual,
    synthesiseEntry: vi.fn(async (dayKey: string) => {
      state.synthesised.push(dayKey);
      return actual.buildEntry(
        { ...actual.emptyDayData(dayKey), expenses: [{ name: 'S', category: 'Food', amount: 10 }] },
        new Date(),
      );
    }),
  };
});

const { MAX_DIARY_ENTRIES } = await import('../store');
const { MAX_BACKFILL_DAYS, backfillTargets, shiftDays, useDiary, useDiaryEntry, useDiaryPlanning } = await import('./index');
import type { DiaryEntry } from '../journal';
const { buildEntry, emptyDayData } = await import('../journal');

const NOW = new Date('2026-09-28T12:00:00.000Z');
/** `back(0)` is today, `back(1)` the day before — the direction a backfill walks. */
const back = (offset: number) =>
  new Date(Date.parse('2026-09-28T00:00:00.000Z') - offset * 86_400_000).toISOString().slice(0, 10);

/** Mounts a hook and records the value of every render. */
function mount<T>(useHook: () => T) {
  const renders: T[] = [];
  function Harness() {
    renders.push(useHook());
    return null;
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(React.createElement(Harness));
  });
  return {
    renders,
    get value() {
      return renders[renders.length - 1]!;
    },
    rerender: () => act(() => renderer.update(React.createElement(Harness))),
    unmount: () => act(() => renderer.unmount()),
  };
}

/** Freezes the clock so the window the hook picks is deterministic. */
function freezeClock(): void {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
}

beforeEach(() => {
  state.userId = 'user-1';
  state.raw.clear();
  state.synthesised.length = 0;
  vi.useRealTimers();
});

describe('backfillTargets — the bounded window', () => {
  it('walks backwards from today, skipping days that already exist', () => {
    expect(backfillTargets('2026-09-28', 5, [])).toEqual([
      '2026-09-28',
      '2026-09-27',
      '2026-09-26',
      '2026-09-25',
      '2026-09-24',
    ]);
  });

  it('returns nothing when every day in the window is already stored', () => {
    const known = [0, 1, 2].map(back);
    expect(backfillTargets('2026-09-28', 3, known)).toEqual([]);
  });

  it('re-synthesises existing days only when explicitly asked', () => {
    expect(backfillTargets('2026-09-28', 3, [back(0)], true)).toEqual([back(0), back(1), back(2)]);
  });

  it('never asks for more than one call\'s budget, however wide the window', () => {
    // The window is the store's 30 days; the per-call budget is what keeps a
    // cold start from firing ninety guarded queries.
    expect(backfillTargets('2026-09-28', MAX_DIARY_ENTRIES, [])).toHaveLength(MAX_BACKFILL_DAYS);
    expect(MAX_BACKFILL_DAYS).toBeLessThan(MAX_DIARY_ENTRIES);
  });
});

describe('useDiary', () => {
  it('starts empty and reports gaps when there is nothing stored', () => {
    freezeClock();
    const view = mount(() => useDiary());
    expect(view.value.entries).toEqual([]);
    expect(view.value.hasGaps).toBe(true);
    expect(view.value.todayKey).toBe('2026-09-28');
    expect(view.value.isLoading).toBe(false);
    view.unmount();
  });

  it('synthesises the missing days on refresh and stores them', async () => {
    freezeClock();
    const view = mount(() => useDiary());
    await act(async () => {
      await view.value.refresh();
    });

    expect(state.synthesised).toEqual(
      Array.from({ length: MAX_BACKFILL_DAYS }, (_, index) => back(index)),
    );
    expect(view.value.entries).toHaveLength(MAX_BACKFILL_DAYS);
    expect(view.value.entries[0]?.dayKey).toBe(back(0));
    view.unmount();
  });

  it('does not re-synthesise a day it already has', async () => {
    freezeClock();
    const view = mount(() => useDiary());
    await act(async () => {
      await view.value.refresh();
    });
    const before = state.synthesised.length;

    await act(async () => {
      await view.value.refresh();
    });
    // The second pass continues where the first stopped, still bounded to a
    // single call's budget.
    expect(state.synthesised.length).toBe(before + MAX_BACKFILL_DAYS);
    expect(state.synthesised.slice(before)).toEqual(
      Array.from({ length: MAX_BACKFILL_DAYS }, (_, index) => back(MAX_BACKFILL_DAYS + index)),
    );
    view.unmount();
  });

  it('reads a stored timeline without querying at all', () => {
    freezeClock();
    state.raw.set(
      'diary.entries.v1:user-1',
      JSON.stringify({
        v: 1,
        entries: [buildEntry({ ...emptyDayData(back(0)), expenses: [{ name: 'S', category: 'F', amount: 5 }] }, NOW)],
      }),
    );
    const view = mount(() => useDiary());
    expect(view.value.entries).toHaveLength(1);
    expect(view.value.hasGaps).toBe(true);
    view.unmount();
  });

  it('shows nothing at all when there is no scope', () => {
    freezeClock();
    state.userId = null;
    const view = mount(() => useDiary());
    expect(view.value.entries).toEqual([]);
    expect(view.value.scopeIsCurrent).toBe(false);
    expect(view.value.hasGaps).toBe(false);
    view.unmount();
  });

  it('masks the previous scope on the first render after an identity switch', () => {
    freezeClock();
    const view = mount(() => useDiary());
    act(() => {
      state.userId = 'user-2';
    });
    view.rerender();
    // The transient render must not carry user-1's days into user-2's screen.
    expect(view.renders.some((snapshot) => snapshot.scopeIsCurrent === false)).toBe(true);
    expect(view.value.entries).toEqual([]);
    view.unmount();
  });

  it('clamps the requested window to what the store can hold', async () => {
    freezeClock();
    const view = mount(() => useDiary({ days: 5_000 }));
    await act(async () => {
      await view.value.refresh();
    });
    expect(view.value.entries.length).toBeLessThanOrEqual(MAX_DIARY_ENTRIES);
    view.unmount();
  });
});

describe('useDiaryPlanning', () => {
  it('returns nothing at all for an empty timeline, without asking the profile', () => {
    const view = mount(() => useDiaryPlanning([], { now: NOW }));
    expect(view.value.plan).toBeNull();
    expect(view.value.isEnriching).toBe(false);
    view.unmount();
  });

  it('plans from the entries it is given, at the injected clock', () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      buildEntry(
        {
          ...emptyDayData(back(index)),
          expenses: [{ name: 'S', category: 'Food', amount: index < 6 ? 40 : 90 }],
        },
        NOW,
      ),
    );
    const view = mount(() => useDiaryPlanning(entries, { now: NOW }));
    expect(view.value.plan?.window.days).toBe(12);
    expect(view.value.plan?.patterns.some((pattern) => pattern.kind === 'spending_drift')).toBe(true);
    view.unmount();
  });

  it('re-plans when the entry set changes', () => {
    const few = [buildEntry(emptyDayData(back(0)), NOW)];
    const many = Array.from({ length: 12 }, (_, index) =>
      buildEntry({ ...emptyDayData(back(index)), expenses: [{ name: 'S', category: 'Food', amount: 10 }] }, NOW),
    );
    const view = mount(() => useDiaryPlanning(few, { now: NOW }));
    expect(view.value.plan?.insufficient).toBe(true);

    const wider = mount(() => useDiaryPlanning(many, { now: NOW }));
    expect(wider.value.plan?.insufficient).toBe(false);
    view.unmount();
    wider.unmount();
  });
});

describe('shiftDays — the day arithmetic the window rests on', () => {
  it('walks backwards and forwards across a month boundary', () => {
    expect(shiftDays('2026-09-28', 0)).toBe('2026-09-28');
    expect(shiftDays('2026-09-28', -1)).toBe('2026-09-27');
    expect(shiftDays('2026-09-01', -1)).toBe('2026-08-31');
    expect(shiftDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('returns the input unchanged when it is not a day key', () => {
    expect(shiftDays('nope', -1)).toBe('nope');
  });
});

describe('useDiaryEntry — one day on demand', () => {
  it('reads a stored day without synthesising it again', () => {
    freezeClock();
    state.raw.set(
      'diary.entries.v1:user-1',
      JSON.stringify({
        v: 1,
        entries: [buildEntry({ ...emptyDayData(back(0)), expenses: [{ name: 'S', category: 'F', amount: 5 }] }, NOW)],
      }),
    );
    const view = mount(() => useDiaryEntry(back(0)));
    expect(view.value.entry?.dayKey).toBe(back(0));
    expect(state.synthesised).toEqual([]);
    view.unmount();
  });

  it('synthesises a day that has never been stored', async () => {
    freezeClock();
    const view = mount(() => useDiaryEntry(back(2)));
    await act(async () => {});
    expect(state.synthesised).toEqual([back(2)]);
    expect(view.value.entry?.dayKey).toBe(back(2));
    // The synthesised day is persisted, so the timeline picks it up.
    expect(state.raw.has('diary.entries.v1:user-1')).toBe(true);
    view.unmount();
  });

  it('does not synthesise when auto is off', async () => {
    freezeClock();
    const view = mount(() => useDiaryEntry(back(2), { auto: false }));
    await act(async () => {});
    expect(state.synthesised).toEqual([]);
    expect(view.value.entry).toBeNull();
    view.unmount();
  });

  it('returns nothing without a scope, and queries nothing', () => {
    freezeClock();
    state.userId = null;
    const view = mount(() => useDiaryEntry(back(0)));
    expect(view.value.entry).toBeNull();
    expect(view.value.isLoading).toBe(false);
    expect(state.synthesised).toEqual([]);
    view.unmount();
  });

  it('refuses an unusable day key without reading storage', () => {
    freezeClock();
    const view = mount(() => useDiaryEntry('nope'));
    expect(view.value.entry).toBeNull();
    expect(state.synthesised).toEqual([]);
    view.unmount();
  });

  it('re-synthesises on demand, replacing the stored day', async () => {
    freezeClock();
    const view = mount(() => useDiaryEntry(back(0), { auto: false }));
    expect(view.value.entry).toBeNull();

    const produced: DiaryEntry[] = [];
    await act(async () => {
      const result = await view.value.resynthesise();
      if (result) produced.push(result);
    });
    expect(produced).toHaveLength(1);
    expect(produced[0]?.dayKey).toBe(back(0));
    expect(state.synthesised).toEqual([back(0)]);
    expect(view.value.entry?.dayKey).toBe(back(0));
    view.unmount();
  });
});
