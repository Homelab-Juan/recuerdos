import { describe, expect, it } from 'vitest';
import { bodyShade, SHADE_MIXES } from './BodyMap';

/**
 * ADR 0026 S3f — the level→shade ramp decision at its pure-function
 * boundary: a weekly-sets level (0–4, from the vendored levelsOf) to the
 * house shade that paints it. The component paints the decision; these
 * pins keep the ramp itself honest — no DOM, no rendering.
 */

/** The accent share a shade expression carries: 0 for the untrained base,
 *  the color-mix percentage for a mixed step, 100 for the accent itself. */
function accentShare(shade: string): number {
  if (shade === 'var(--rz-accent)') return 100;
  if (shade === 'var(--rz-bm-base)') return 0;
  return Number(/(\d+)%/.exec(shade)?.[1]);
}

describe('body-map shade ramp (ADR 0026 S3f)', () => {
  it('maps l0–l4 onto the house accent scale', () => {
    expect(bodyShade(0)).toBe('var(--rz-bm-base)');
    expect(bodyShade(1)).toBe(`color-mix(in srgb, var(--rz-accent) ${SHADE_MIXES[0]}%, var(--rz-bm-base))`);
    expect(bodyShade(2)).toBe(`color-mix(in srgb, var(--rz-accent) ${SHADE_MIXES[1]}%, var(--rz-bm-base))`);
    expect(bodyShade(3)).toBe(`color-mix(in srgb, var(--rz-accent) ${SHADE_MIXES[2]}%, var(--rz-bm-base))`);
    expect(bodyShade(4)).toBe('var(--rz-accent)');
  });

  it('is a ramp: the accent share rises with the level, l4 being the accent itself', () => {
    expect([0, 1, 2, 3, 4].map((l) => accentShare(bodyShade(l)))).toEqual([0, ...SHADE_MIXES, 100]);
  });

  it('clamps anything off the ramp to its ends', () => {
    expect(bodyShade(-2)).toBe(bodyShade(0));
    expect(bodyShade(9)).toBe(bodyShade(4));
    expect(bodyShade(Number.NaN)).toBe(bodyShade(0));
    expect(bodyShade(2.4)).toBe(bodyShade(2));
    expect(bodyShade(2.6)).toBe(bodyShade(3));
  });
});
