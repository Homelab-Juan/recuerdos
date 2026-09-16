import { describe, expect, it } from 'vitest';
import { isWideLayoutWidth, WIDE_LAYOUT_BREAKPOINT } from '../utils/scaling';

describe('isWideLayoutWidth (DA2 dashboard breakpoint)', () => {
  it('separates the 390px mobile rendition from the 1280px desktop rendition', () => {
    expect(WIDE_LAYOUT_BREAKPOINT).toBe(768);
    expect(isWideLayoutWidth(390)).toBe(false);
    expect(isWideLayoutWidth(767)).toBe(false);
    expect(isWideLayoutWidth(768)).toBe(true);
    expect(isWideLayoutWidth(1280)).toBe(true);
  });
});
