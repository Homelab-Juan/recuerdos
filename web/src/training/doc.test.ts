import { describe, expect, it } from 'vitest';
import {
  docWorkouts,
  durationSecs,
  joinCalories,
  provenanceOf,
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
});