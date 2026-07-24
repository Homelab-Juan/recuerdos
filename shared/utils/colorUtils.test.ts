import { describe, expect, it } from 'vitest';
import { getContrastTextColor, getRelativeLuminance } from './colorUtils';

describe('getRelativeLuminance', () => {
  it('returns 0 for black', () => {
    expect(getRelativeLuminance('#000000')).toBe(0);
  });

  it('returns 1 for white', () => {
    expect(getRelativeLuminance('#FFFFFF')).toBe(1);
  });

  it('returns ~0.5 for mid-grey (#808080)', () => {
    const l = getRelativeLuminance('#808080');
    expect(l).toBeGreaterThan(0.45);
    expect(l).toBeLessThan(0.55);
  });

  it('handles expense red (#EF4444) correctly', () => {
    const l = getRelativeLuminance('#EF4444');
    expect(l).toBeLessThan(0.5);
  });

  it('handles income green (#22C55E) correctly', () => {
    const l = getRelativeLuminance('#22C55E');
    expect(l).toBeGreaterThan(0.5);
  });

  it('handles fallback grey (#a89c89) correctly', () => {
    const l = getRelativeLuminance('#a89c89');
    expect(l).toBeGreaterThan(0.5);
  });

  it('returns 0 for malformed hex (missing hash)', () => {
    expect(getRelativeLuminance('000000')).toBe(0);
  });

  it('returns 0 for empty string', () => {
    expect(getRelativeLuminance('')).toBe(0);
  });
});

describe('getContrastTextColor', () => {
  it('returns dark text for light background', () => {
    expect(getContrastTextColor('#FFFFFF')).toBe('#1a1a1a');
  });

  it('returns light text for dark background', () => {
    expect(getContrastTextColor('#000000')).toBe('#f5f5f5');
  });

  it('returns light text for expense red (#EF4444)', () => {
    expect(getContrastTextColor('#EF4444')).toBe('#f5f5f5');
  });

  it('returns dark text for income green (#22C55E)', () => {
    expect(getContrastTextColor('#22C55E')).toBe('#1a1a1a');
  });

  it('returns dark text for fallback grey (#a89c89)', () => {
    expect(getContrastTextColor('#a89c89')).toBe('#1a1a1a');
  });

  it('returns dark text for overflow beige (#bdb6a4)', () => {
    expect(getContrastTextColor('#bdb6a4')).toBe('#1a1a1a');
  });

  it('returns dark text for root center sage (#7c9070)', () => {
    expect(getContrastTextColor('#7c9070')).toBe('#1a1a1a');
  });

  it('returns light text for savings blue (#3B82F6)', () => {
    expect(getContrastTextColor('#3B82F6')).toBe('#f5f5f5');
  });

  it('returns dark text for investment gold (#d9a441)', () => {
    expect(getContrastTextColor('#d9a441')).toBe('#1a1a1a');
  });

  it('returns dark text for savings purple (#9b8bc4)', () => {
    expect(getContrastTextColor('#9b8bc4')).toBe('#1a1a1a');
  });
});
