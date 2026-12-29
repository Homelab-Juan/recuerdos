// ADR 0026 S1 smoke test: the lazy boundary resolves, the catalogue lookups
// work through it, and the pinned v1.4.7 dataset is the one we think it is.
import { describe, expect, it } from 'vitest';
import { catalogue, exerciseData } from './load';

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
});
