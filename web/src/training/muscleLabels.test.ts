import { describe, expect, it } from 'vitest';
import { muscleLabel, muscleList, plural } from './muscleLabels';

describe('muscle labels (walker audit, slice A)', () => {
  it('turns the lib slugs into the words a person reads', () => {
    expect(muscleLabel('front-delts')).toBe('front delts');
    expect(muscleLabel('trapezius')).toBe('trapezius');
    expect(muscleLabel('a_b-c')).toBe('a b c');
    expect(muscleList(['front-delts', 'trapezius'])).toBe('front delts, trapezius');
    expect(muscleList([])).toBe('');
  });

  it('counts truthfully', () => {
    expect(plural(1, 'muscle group')).toBe('1 muscle group');
    expect(plural(2, 'muscle group')).toBe('2 muscle groups');
    expect(plural(1, 'week', 'weeks')).toBe('1 week');
    expect(plural(0, 'muscle group')).toBe('0 muscle groups');
  });
});
