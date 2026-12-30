// The Speediance→openGym map resolver: map.go's Lookup semantics (case +
// edge trim, nothing else), the tier/custom/stale contract, and the openGym
// media origin. The map itself is a byte copy of the CLI's — the "every entry
// joins" pin below is what keeps a regenerated map a plain file replacement.
import { afterEach, describe, expect, it, vi } from 'vitest';
import MAP from './exercise-map.json' with { type: 'json' };
import { EXIDX } from './exercises';
import { ogMediaUrl, resolveExercise, stillOf } from './speediance-resolve';

const entries = (MAP as { entries: Array<{ speediance_name: string; opengym_id: number | string | null; tier: string }> }).entries;

describe('resolveExercise — the map.go Lookup mirror', () => {
  it('resolves a mapped name to the catalogue row and its tier', () => {
    const hit = resolveExercise('Barbell Deadlift');
    expect(hit?.tier).toBe('exact');
    // The map carries the number 32; the catalogue's id is zero-padded "0032".
    expect(hit?.ex?.id).toBe('0032');
    expect(hit?.ex?.n).toBe('barbell deadlift');
    // The entry rides the result verbatim (names, note) for secondary text.
    expect(hit?.entry.speediance_name).toBe('Barbell Deadlift');
  });

  it('is case-insensitive and edge-trimmed — map.go ToLower(TrimSpace(.))', () => {
    expect(resolveExercise('BARBELL DEADLIFT')?.ex?.id).toBe('0032');
    expect(resolveExercise('barbell deadlift')?.ex?.id).toBe('0032');
    expect(resolveExercise('  Barbell Deadlift\t')?.ex?.id).toBe('0032');
  });

  it('finds entries whose stored names carry edge whitespace', () => {
    // The map carries ' Prone Incline Dual-Handle Triceps Pushdown' (a
    // leading space); the trimmed query still finds it — both sides trim.
    expect(resolveExercise('Prone Incline Dual-Handle Triceps Pushdown')?.entry.speediance_name)
      .toBe(' Prone Incline Dual-Handle Triceps Pushdown');
    expect(resolveExercise(' Prone Incline Dual-Handle Triceps Pushdown ')?.tier).toBe('near');
  });

  it('does NOT absorb punctuation divergences at lookup time', () => {
    // Word-shaping happened at generation (the CLI's matcher), not here:
    // the map says "Straight-Leg Sit-Ups" (id 4008) and nothing else.
    expect(resolveExercise('Straight-Leg Sit-Ups')?.ex?.id).toBe('4008');
    expect(resolveExercise('straight-leg sit-ups')?.ex?.id).toBe('4008');
    expect(resolveExercise('Straight Leg Sit-Ups')).toBeNull();
  });

  it('answers the custom tier with no catalogue row', () => {
    const hit = resolveExercise('Assisted Squat');
    expect(hit?.tier).toBe('custom');
    expect(hit?.ex).toBeNull();
    expect(hit?.entry.note).toContain('NO_MATCH');
  });

  it('answers null for unmapped, empty and stale names', () => {
    expect(resolveExercise('Nonexistent Exercise XYZ')).toBeNull();
    expect(resolveExercise('')).toBeNull();
    expect(resolveExercise('   ')).toBeNull();
    expect(resolveExercise(null)).toBeNull();
    expect(resolveExercise(undefined)).toBeNull();
    // Stale: the mapped id leaves the catalogue → null (the row falls back
    // to the Speediance-verbatim name, like a miss).
    const row = EXIDX['0032'];
    delete EXIDX['0032'];
    expect(resolveExercise('Barbell Deadlift')).toBeNull();
    EXIDX['0032'] = row;
    expect(resolveExercise('Barbell Deadlift')?.ex?.id).toBe('0032');
  });

  it('joins every entry of the vendored map — name-agnostic, swap-ready', () => {
    // Nothing here hardcodes a name: every entry the regenerated map carries
    // must resolve, with the catalogue row exactly when it carries an id.
    expect(entries.length).toBeGreaterThan(900);
    for (const entry of entries) {
      const hit = resolveExercise(entry.speediance_name);
      expect(hit, entry.speediance_name).toBeTruthy();
      if (entry.opengym_id != null) {
        expect(hit?.ex, `${entry.speediance_name} → ${entry.opengym_id}`).toBeTruthy();
        expect(hit?.tier).not.toBe('custom');
      } else {
        expect(hit?.ex).toBeNull();
        expect(hit?.tier).toBe('custom');
      }
    }
  });
});

describe('ogMediaUrl / stillOf — the openGym media origin', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it('prefixes the vendored same-origin-relative paths with the origin', () => {
    expect(ogMediaUrl('exercise-media/still/0032.webp'))
      .toBe('https://opengym.juancasa.party/exercise-media/still/0032.webp');
    // A leading slash does not double up.
    expect(ogMediaUrl('/exercise-media/still/0032.webp'))
      .toBe('https://opengym.juancasa.party/exercise-media/still/0032.webp');
  });

  it('passes an already-absolute URL through', () => {
    expect(ogMediaUrl('https://cdn.example/x.webp')).toBe('https://cdn.example/x.webp');
    expect(ogMediaUrl('')).toBe('');
  });

  it('stillOf renders the still on the openGym origin', () => {
    const ex = EXIDX['0032'];
    expect(ex).toBeDefined();
    expect(stillOf(ex)).toBe('https://opengym.juancasa.party/exercise-media/still/0032.webp');
  });

  it('honours VITE_OGYM_ORIGIN — a build can point the media elsewhere', async () => {
    vi.stubEnv('VITE_OGYM_ORIGIN', 'https://og.test/base/');
    const mod = await import('./speediance-resolve');
    expect(mod.ogMediaUrl('exercise-media/still/x.webp'))
      .toBe('https://og.test/base/exercise-media/still/x.webp');
  });
});
