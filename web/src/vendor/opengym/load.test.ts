// ADR 0026 S1 smoke test: the lazy boundary resolves, the catalogue lookups
// work through it, and the pinned v1.4.7 dataset is the one we think it is.
import { describe, expect, it } from 'vitest';
import { catalogue, exerciseData, speedianceMap } from './load';

describe('vendored openGym boundary', () => {
  it('lazy-loads the catalogue and its data', async () => {
    const ex = await catalogue();
    const data = await exerciseData();
    expect(ex.EXIDX).toBeTypeOf('object');
    expect(data.EXDB.length).toBe(5632);
  });

  it('resolves a known id through EXIDX', async () => {
    const { EXIDX } = await catalogue();
    // 0025 is barbell bench press in the v1.4.7 catalogue.
    expect(EXIDX['0025']).toBeDefined();
    expect(EXIDX['0025'].n).toMatch(/bench press/i);
  });

  it('canonicalises an alias onto a builtin EXIDX knows', async () => {
    const { EXIDX, canonicalExId } = await catalogue();
    const { EXALIAS } = await exerciseData();
    const alias = Object.keys(EXALIAS)[0];
    const canonical = canonicalExId(alias);
    expect(canonical).not.toBe(alias);
    expect(EXIDX[canonical]).toBeDefined();
  });

  it('exposes the 5632-exercise catalogue', async () => {
    const { CATALOGUE } = await catalogue();
    expect(CATALOGUE.length).toBe(5632);
  });

  it('lazy-loads the Speediance→openGym map resolver with the catalogue', async () => {
    const og = await speedianceMap();
    // The vendored map's own exact entry joins the catalogue through the
    // resolver (owner decision 2026-12-30: openGym is the render authority).
    const hit = og.resolveExercise('Barbell Deadlift');
    expect(hit?.ex?.id).toBe('0032');
    expect(hit?.tier).toBe('exact');
    // The still rides the openGym origin, absolute for the PWA.
    expect(og.stillOf(hit!.ex!)).toMatch(/^https:\/\/opengym\.juancasa\.party\/exercise-media\/still\//);
    // And the module merges the catalogue's own helpers beside the resolver.
    expect(typeof og.imgSrc).toBe('function');
    expect(typeof og.figureOf).toBe('function');
  });
});
