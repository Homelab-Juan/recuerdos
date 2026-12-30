import { describe, expect, it } from 'vitest';
import {
  adaptOpenCount,
  adaptResolveEntry,
  appendCoachNote,
  appendCustomEx,
  appendRoutineEx,
  appendSet,
  applyAdaptChanges,
  asLibState,
  coverageCounts,
  docWorkouts,
  durationSecs,
  joinCalories,
  latestWorkout,
  localISO,
  markAdaptStale,
  provenanceOf,
  readySlugs,
  recentWeighIns,
  renameRoutine,
  rowOf,
  setsDone,
  speedianceIdOf,
  startBuiltSession,
  volumeOf,
  type DocState,
  type DocWorkout,
} from './doc';
import type { CoachChange } from './coach';

const strength: DocWorkout = {
  id: 'w1',
  d: '2026-12-28',
  start: 1000,
  end: 61000,
  name: 'Push',
  note: 'speediance:1134289',
  entries: [
    { id: '0171', sets: [{ w: 12, r: 10, done: true }, { w: 12, r: 8, done: true }, { w: 12, r: 6, done: false }] },
  ],
};

describe('the document facade (ADR 0026 S3)', () => {
  it('filters the workouts list defensively', () => {
    const state: DocState = { workouts: [strength, null, undefined, 'junk'] as unknown as DocWorkout[] };
    expect(docWorkouts(state)).toHaveLength(1);
    expect(docWorkouts(null)).toHaveLength(0);
    expect(docWorkouts({})).toHaveLength(0);
  });

  it('reads provenance and the sidecar join key', () => {
    expect(provenanceOf(strength)).toBe('speediance');
    expect(speedianceIdOf(strength)).toBe('1134289');
    expect(provenanceOf({ id: 'x', d: '2026-12-28' })).toBe('manual');
    expect(speedianceIdOf({ id: 'x', d: '2026-12-28', note: 'speediance:health:abc:20261228' })).toBeNull();
    expect(provenanceOf({ id: 'x', d: '2026-12-28', note: 'coach says hi' })).toBe('external');
  });

  it('counts done sets, duration and volume', () => {
    expect(setsDone(strength)).toBe(2);
    expect(durationSecs(strength)).toBe(60);
    expect(durationSecs({ id: 'x', d: '2026-12-28' })).toBe(0);
    expect(volumeOf(strength)).toBe(12 * 18); // the document carries no vol: sum w*r
    expect(volumeOf({ ...strength, vol: 99 })).toBe(99);
  });

  it('flattens to a list row', () => {
    const row = rowOf(strength);
    expect(row.id).toBe('w1');
    expect(row.name).toBe('Push');
    expect(row.provenance).toBe('speediance');
    expect(row.speedianceId).toBe('1134289');
    expect(row.setsDone).toBe(2);
    expect(row.raw).toBe(strength);
  });

  it('joins calories only through a speediance provenance note', () => {
    const calories = { '1134289': 342 };
    expect(joinCalories(calories, strength)).toBe(342);
    expect(joinCalories(calories, { id: 'y', d: '2026-12-28' })).toBeNull();
    expect(joinCalories({}, strength)).toBeNull();
  });

  it('appendSet appends to an existing entry without mutating the input', () => {
    const before = JSON.parse(JSON.stringify(strength)) as DocWorkout;
    const res = appendSet({ workouts: [strength] }, {
      date: '2026-12-28', name: 'Push', entryId: '0171', set: { w: 14, r: 5 },
    });
    expect(res.newWorkout).toBe(false);
    expect(res.newEntry).toBe(false);
    const updated = docWorkouts(res.state)[0];
    expect(updated.entries?.[0].sets).toHaveLength(4);
    expect(updated.entries?.[0].sets?.[3]).toEqual({ w: 14, r: 5, done: true });
    // The input state is untouched: the caller PUTs the returned copy.
    expect(strength).toEqual(before);
    expect(docWorkouts(res.state)[0].entries?.[0].sets).toHaveLength(4);
  });

  it('appendSet creates the entry or the workout when absent', () => {
    const res = appendSet({ workouts: [strength] }, {
      date: '2026-12-28', name: 'Push', entryId: '9999', set: { sec: 30, w: 0 },
    });
    expect(res.newEntry).toBe(true);
    expect(res.newWorkout).toBe(false);
    const updated = docWorkouts(res.state)[0];
    expect(updated.entries).toHaveLength(2);
    expect(updated.entries?.[1]).toEqual({ id: '9999', sets: [{ sec: 30, w: 0, done: true }] });

    const fresh = appendSet({ workouts: [] }, {
      date: '2026-12-29', name: 'Pull', entryId: '0171', set: { w: 20, r: 5 },
    });
    expect(fresh.newWorkout).toBe(true);
    const w = docWorkouts(fresh.state)[0];
    expect(w.d).toBe('2026-12-29');
    expect(w.name).toBe('Pull');
    expect(w.entries?.[0].sets).toHaveLength(1);
  });

  it('localISO is the local calendar day, never the UTC shift', () => {
    // 2026-12-29T23:30 local == a UTC date of the same day or the next one
    // depending on the offset; localISO must follow the wall clock.
    const d = new Date(2026, 11, 29, 23, 30);
    expect(localISO(d)).toBe('2026-12-29');
    const late = new Date(2026, 11, 29, 0, 30);
    expect(localISO(late)).toBe('2026-12-29');
  });

  it('coverageCounts and readySlugs shape the lib rows purely', () => {
    const rows = [
      { slug: 'chest', status: 'below' },
      { slug: 'back', status: 'in' },
      { slug: 'legs', status: 'above' },
      { slug: 'arms', status: 'below' },
    ];
    expect(coverageCounts(rows)).toEqual({ below: 2, in: 1, above: 1 });
    expect(coverageCounts([])).toEqual({ below: 0, in: 0, above: 0 });
    expect(readySlugs({ chest: 0.1, back: 0.9 }, 0.25)).toEqual(['chest']);
    expect(readySlugs({}, 0.25)).toEqual([]);
  });

  it('recentWeighIns sorts ascending and takes the tail', () => {
    const state: DocState = {
      bodyweight: [
        { d: '2026-12-02', w: 80.2 },
        { d: '2026-12-01', w: 80.5 },
        { d: '2026-12-03', w: 80.0 },
      ],
    };
    const all = recentWeighIns(state);
    expect(all.map((e) => e.d)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    const tail = recentWeighIns(state, 2);
    expect(tail.map((e) => e.d)).toEqual(['2026-12-02', '2026-12-03']);
    expect(recentWeighIns(null)).toEqual([]);
    expect(recentWeighIns({})).toEqual([]);
  });

  it('renameRoutine and appendRoutineEx are immutable and id-addressed', () => {
    const state: DocState = {
      routines: [{ id: 'r1', name: 'Push', ex: [{ id: '434', sets: 3, reps: 10 }] }],
    };
    const renamed = renameRoutine(state, 'r1', 'Push day');
    expect(state.routines?.[0].name).toBe('Push'); // the base document is untouched
    expect(renamed.routines?.[0].name).toBe('Push day');
    expect(renameRoutine(state, 'nope', 'X').routines?.[0].name).toBe('Push');

    const withEx = appendRoutineEx(renamed, 'r1', { id: '171', sets: 4, reps: 6 });
    expect(withEx.found).toBe(true);
    expect(withEx.state.routines?.[0].ex).toHaveLength(2);
    expect(withEx.state.routines?.[0].ex?.[1]).toEqual({ id: '171', sets: 4, reps: 6 });
    expect(renamed.routines?.[0].ex).toHaveLength(1); // the input document is untouched

    const missing = appendRoutineEx(renamed, 'nope', { id: '1' });
    expect(missing.found).toBe(false);
    expect(missing.state).toBe(renamed); // no clone when nothing matched
  });
});

describe('the lib boundary and the history order (walker audit, slice A)', () => {
  it('asLibState shapes a null document the way the engine does', () => {
    const shaped = asLibState(null);
    // The vendored lib's call sites assume these exist (S.workouts.filter,
    // S.week![d]): a fresh profile must not hand them undefined.
    expect(shaped.workouts).toEqual([]);
    expect(shaped.routines).toEqual([]);
    expect(shaped.week).toEqual({});
    expect(shaped.dayPlan).toEqual({});
    expect(shaped.exWeights).toEqual({});
    expect(shaped.customEx).toEqual([]);
    expect(shaped.bodyweight).toEqual([]);
    expect(shaped.unit).toBe('kg');
    expect(shaped.restSec).toBe(90);
    expect(shaped.reminder).toEqual({ on: false, time: '08:00', tz: null });
  });

  it('asLibState lets stored fields win and skips stored nulls', () => {
    const shaped = asLibState({ workouts: [strength], unit: 'lb' });
    expect(shaped.workouts).toHaveLength(1);
    expect(shaped.unit).toBe('lb');
    expect(shaped.restSec).toBe(90); // untouched fields keep the default
    // A stored null would crash the lib's guards; the boundary skips it.
    const hostile = asLibState({ workouts: null as unknown as DocWorkout[] });
    expect(hostile.workouts).toEqual([]);
  });

  it('docWorkouts lists newest first, stable within a day', () => {
    // Mirrors the engine's list_workouts contract (reads.go: stable sort on
    // `d` descending). The document stores insertion order; the UI must not.
    const state: DocState = {
      workouts: [
        { id: 'old', d: '2026-12-01' },
        { id: 'new', d: '2026-12-30' },
        { id: 'mid1', d: '2026-12-15' },
        { id: 'mid2', d: '2026-12-15' },
      ],
    };
    expect(docWorkouts(state).map((w) => w.id)).toEqual(['new', 'mid1', 'mid2', 'old']);
  });
});

describe('the coach writes', () => {
  it('appendCoachNote appends, caps at 600 and is immutable', () => {
    const base: DocState = { coach: { profile: { notes: 'first' } } };
    const next = appendCoachNote(base, 'second');
    const notes = ((next.coach as { profile: { notes: string } }).profile.notes);
    expect(notes).toBe('first\nsecond');
    expect(((base.coach as { profile: { notes: string } }).profile.notes)).toBe('first'); // untouched

    const long = appendCoachNote({}, 'x'.repeat(596) + ' tail');
    const longNotes = ((long.coach as { profile: { notes: string } }).profile.notes);
    expect(longNotes).toHaveLength(600);
    expect(longNotes.endsWith('tail')).toBe(true);

    expect(appendCoachNote({}, '   ')).toEqual({}); // empty is a no-op
  });

  it('appendCustomEx adds once, marked custom, with a fresh id', () => {
    const { state, added } = appendCustomEx({}, { n: 'Turkish get-up', bp: 'Bottoms up' });
    expect(added).toBe(true);
    const ex = state.customEx?.[0];
    expect(ex?.n).toBe('Turkish get-up');
    expect(ex?.custom).toBe(true);
    expect(ex?.id).toMatch(/^cx/);
    expect(ex?.bp).toBe('Bottoms up');

    const dupe = appendCustomEx(state, { n: 'turkish get-up' });
    expect(dupe.added).toBe(false);
    expect(dupe.state).toBe(state);
    expect(appendCustomEx({}, { n: '  ' }).added).toBe(false);
  });

  it('startBuiltSession builds planned entries and is idempotent', () => {
    const items = [
      { id: '434', sets: 2, mode: 'reps', reps: 8, weight: 14 },
      { id: '171', sets: 1, mode: 'time', sec: 40 },
    ];
    const first = startBuiltSession({}, { date: '2026-12-29', name: 'Coach session', items });
    expect(first.newWorkout).toBe(true);
    const workout = first.state.workouts?.[0];
    expect(workout?.d).toBe('2026-12-29');
    expect(workout?.entries?.[0]).toEqual({ id: '434', sets: [{ r: 8, w: 14, done: false }, { r: 8, w: 14, done: false }] });
    expect(workout?.entries?.[1]).toEqual({ id: '171', sets: [{ sec: 40, done: false }] });

    const again = startBuiltSession(first.state, { date: '2026-12-29', name: 'Coach session', items });
    expect(again.newWorkout).toBe(false);
    expect(again.state.workouts?.[0].entries).toHaveLength(2); // nothing added twice

    const merged = startBuiltSession(first.state, { date: '2026-12-29', name: 'Coach session', items: [{ id: '999', sets: 1, mode: 'reps', reps: 5 }] });
    expect(merged.newWorkout).toBe(false);
    expect(merged.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['434', '171', '999']);
  });

  it('latestWorkout picks the latest date, ties to the last written', () => {
    const state: DocState = {
      workouts: [
        { id: 'a', d: '2026-12-27', entries: [] },
        { id: 'b', d: '2026-12-29', entries: [] },
        { id: 'c', d: '2026-12-28', entries: [] },
        { id: 'd', d: '2026-12-29', entries: [] },
      ],
    };
    expect(latestWorkout(state)?.id).toBe('d');
    expect(latestWorkout(null)).toBeNull();
    expect(latestWorkout({})).toBeNull();
  });
});

describe('adapt resolve + stale marking', () => {
  const session: DocWorkout = {
    id: 'wA',
    d: '2026-12-29',
    entries: [
      { id: '434', sets: [{ r: 10, done: true }, { r: 10, done: false }] },
      { id: '171', sets: [{ r: 8, done: false }, { r: 8, done: false }] },
      { id: '222', sets: [{ r: 6, done: true }] },
    ],
  };

  it('adaptResolveEntry finds the anchor, falls back to a unique id, else -1', () => {
    expect(adaptResolveEntry(session, { id: 'c', type: 'sets', target: {}, entry: 1, exId: '171' })).toBe(1);
    // The session moved on: the index now holds another exercise, but 171
    // is still uniquely present.
    const moved: DocWorkout = { ...session, entries: [{ id: 'x', sets: [] }, ...(session.entries ?? [])] };
    expect(adaptResolveEntry(moved, { id: 'c', type: 'sets', target: {}, entry: 0, exId: '171' })).toBe(2);
    // Two of the same exercise and a stale anchor: no unique fallback.
    const ambiguous: DocWorkout = { id: 'z', d: '', entries: [{ id: '171', sets: [] }, { id: '171', sets: [] }] };
    expect(adaptResolveEntry(ambiguous, { id: 'c', type: 'sets', target: {}, entry: 2, exId: '171' })).toBe(-1);
    expect(adaptResolveEntry(session, { id: 'c', type: 'sets', target: {}, exId: '171' })).toBe(-1); // no anchor
    expect(adaptResolveEntry(session, { id: 'c', type: 'sets', target: {}, entry: 0 })).toBe(-1); // no exId
  });

  it('adaptOpenCount counts the work left', () => {
    expect(adaptOpenCount(session.entries?.[0])).toBe(1);
    expect(adaptOpenCount(session.entries?.[2])).toBe(0);
    expect(adaptOpenCount(undefined)).toBe(0);
  });

  it('markAdaptStale marks the unappliable, keeps the rest fresh', () => {
    const changes: CoachChange[] = [
      { id: 'fresh', type: 'sets', target: {}, entry: 0, exId: '434', sets: 3 },
      { id: 'closed', type: 'sets', target: {}, entry: 2, exId: '222', sets: 3 },
      { id: 'movedOn', type: 'move', target: {}, entry: 0, exId: '434', place: 'next' },
      { id: 'noSwapTo', type: 'swap', target: {}, entry: 1, exId: '171' },
      { id: 'noAddTo', type: 'add', target: {}, sets: 2 },
      { id: 'gone', type: 'sets', target: {}, entry: 9, exId: '777' },
    ];
    const marked = markAdaptStale(session, changes);
    const byId = Object.fromEntries(marked.map((c) => [c.id, c.stale]));
    expect(byId).toEqual({
      fresh: false,
      closed: true, // no open work left
      movedOn: true, // already under way (a logged set)
      noSwapTo: true,
      noAddTo: true,
      gone: true, // the exercise is not in the session
    });
    expect(markAdaptStale(null, changes).every((c) => c.stale)).toBe(true);
  });
});

describe('applyAdaptChanges', () => {
  const session = (): DocWorkout => ({
    id: 'wA',
    d: '2026-12-29',
    entries: [
      { id: '434', sets: [{ r: 10, done: true }, { r: 10, done: false }] },
      { id: '171', sets: [{ r: 8, done: false }, { r: 8, done: false }] },
    ],
  });
  const withSession = (w: DocWorkout): DocState => ({ workouts: [w] });
  const change = (over: Partial<CoachChange>): CoachChange & { accepted: boolean } => ({
    id: over.id ?? 'c',
    type: over.type ?? 'sets',
    target: {},
    accepted: true,
    ...over,
  });

  it('swaps in place when nothing is logged, and beside when it is', () => {
    const inplace = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 's1', type: 'swap', to: '222', exId: '171', entry: 1, reps: 6 })]);
    expect(inplace.applied).toEqual(['s1']);
    const swapped = inplace.state.workouts?.[0].entries?.[1];
    expect(swapped?.id).toBe('222');
    expect(swapped?.sets).toEqual([{ r: 6, done: false }, { r: 6, done: false }]);

    const underway = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 's2', type: 'swap', to: '222', exId: '434', entry: 0 })]);
    const entries = underway.state.workouts?.[0].entries;
    expect(entries?.[0].sets).toEqual([{ r: 10, done: true }]); // the logged row stays
    expect(entries?.[1]).toEqual({ id: '222', sets: [{ r: 10, done: false }] }); // the replacement goes in beside
  });

  it('trims and pads sets, and only touches open rows for reps/weight', () => {
    const trimmed = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 't', type: 'sets', exId: '171', entry: 1, sets: 1 })]);
    expect(trimmed.state.workouts?.[0].entries?.[1].sets).toHaveLength(1);

    const padded = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'p', type: 'sets', exId: '171', entry: 1, sets: 4 })]);
    expect(padded.state.workouts?.[0].entries?.[1].sets).toHaveLength(4);

    const reps = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'r', type: 'reps', exId: '434', entry: 0, reps: 5 })]);
    expect(reps.state.workouts?.[0].entries?.[0].sets).toEqual([{ r: 10, done: true }, { r: 5, done: false }]);

    const pct = applyAdaptChanges(withSession({ id: 'wB', d: '', entries: [{ id: '1', sets: [{ w: 20, r: 8, done: false }] }] }, ), 'wB', [change({ id: 'w1', type: 'weight', exId: '1', entry: 0, pct: 10 })]);
    expect(pct.state.workouts?.[0].entries?.[0].sets?.[0].w).toBe(22);
    const abs = applyAdaptChanges(withSession({ id: 'wB', d: '', entries: [{ id: '1', sets: [{ w: 20, r: 8, done: false }] }] }), 'wB', [change({ id: 'w2', type: 'weight', exId: '1', entry: 0, weight: 30 })]);
    expect(abs.state.workouts?.[0].entries?.[0].sets?.[0].w).toBe(30);
  });

  it('skips keep logged rows or drop the entry; move reorders; rest writes the entry', () => {
    const skipOpen = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'k', type: 'skip', exId: '171', entry: 1 })]);
    expect(skipOpen.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['434']);

    const skipLogged = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'k2', type: 'skip', exId: '434', entry: 0 })]);
    expect(skipLogged.state.workouts?.[0].entries?.[0].sets).toEqual([{ r: 10, done: true }]);

    const last = applyAdaptChanges(
      withSession({ id: 'wC', d: '', entries: [{ id: 'A', sets: [{ r: 1, done: true }] }, { id: 'B', sets: [{ r: 1, done: false }] }, { id: 'C', sets: [{ r: 1, done: false }] }] }),
      'wC',
      [change({ id: 'm', type: 'move', exId: 'B', entry: 1, place: 'last' })],
    );
    expect(last.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['A', 'C', 'B']);

    const next = applyAdaptChanges(
      withSession({ id: 'wC', d: '', entries: [{ id: 'A', sets: [{ r: 1, done: true }] }, { id: 'B', sets: [{ r: 1, done: false }] }, { id: 'C', sets: [{ r: 1, done: false }] }] }),
      'wC',
      [change({ id: 'm2', type: 'move', exId: 'C', entry: 2, place: 'next' })],
    );
    expect(next.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['A', 'C', 'B']);

    const rest = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'rs', type: 'rest', exId: '171', entry: 1, rest: 90 })]);
    expect(rest.state.workouts?.[0].entries?.[1].rest).toBe(90);
  });

  it('adds after the anchor (or at the end) and reports stale/unknown honestly', () => {
    const anchored = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'a1', type: 'add', to: '555', sets: 2, reps: 12, entry: 0, exId: '434' })]);
    expect(anchored.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['434', '555', '171']);
    expect(anchored.state.workouts?.[0].entries?.[1].sets).toEqual([{ r: 12, done: false }, { r: 12, done: false }]);

    const tail = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'a2', type: 'add', to: '555', sets: 1 })]);
    expect(tail.state.workouts?.[0].entries?.map((e) => e.id)).toEqual(['434', '171', '555']);

    const staleAdd = applyAdaptChanges(withSession(session()), 'wA', [change({ id: 'a3', type: 'add', sets: 1 })]);
    expect(staleAdd.applied).toEqual([]);
    expect(staleAdd.stale).toEqual(['a3']);

    const unknown = applyAdaptChanges(withSession(session()), 'nope', [change({ id: 'u' })]);
    expect(unknown.applied).toEqual([]);
    expect(unknown.stale).toEqual(['u']);
  });

  it('never touches the base document', () => {
    const base = withSession(session());
    applyAdaptChanges(base, 'wA', [change({ id: 'x', type: 'swap', to: '222', exId: '171', entry: 1 })]);
    expect(base.workouts?.[0].entries?.[1].id).toBe('171'); // the input is untouched
  });
});