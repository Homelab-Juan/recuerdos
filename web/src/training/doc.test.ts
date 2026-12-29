import { describe, expect, it } from 'vitest';
import {
  appendRoutineEx,
  appendSet,
  coverageCounts,
  docWorkouts,
  durationSecs,
  joinCalories,
  localISO,
  provenanceOf,
  readySlugs,
  recentWeighIns,
  renameRoutine,
  rowOf,
  setsDone,
  speedianceIdOf,
  volumeOf,
  type DocState,
  type DocWorkout,
} from './doc';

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