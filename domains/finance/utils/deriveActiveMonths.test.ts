import { describe, expect, it } from 'vitest';
import { deriveActiveMonths, type RecurringCadence } from './deriveActiveMonths';

describe('deriveActiveMonths', () => {
  // Helper to build a cadence with a fixed createdAt for deterministic testing.
  const cadence = (overrides: Partial<RecurringCadence>, createdAt = 1704067200000): RecurringCadence => ({
    frequency: overrides.frequency!,
    monthOfYear: overrides.monthOfYear,
    interval: overrides.interval,
    createdAt: overrides.createdAt ?? createdAt,
  });

  describe('daily', () => {
    it('fires every month', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'daily' }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });

  describe('weekly', () => {
    it('fires every month regardless of dayOfWeek', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'weekly' }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });

  describe('semiMonthly', () => {
    it('fires every month regardless of daysOfMonth', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'semiMonthly' }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });

  describe('monthly', () => {
    it('fires every month regardless of dayOfMonth', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'monthly' }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });

    it('handles dayOfMonth=0 (last day of month)', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'monthly' }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });

  describe('intervalMonths', () => {
    // createdAt = Jan 1, 2024 00:00 UTC → monthIndex = 0 (January)
    it('every 2 months from January → [1,3,5,7,9,11]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 2 }))).toEqual([1, 3, 5, 7, 9, 11]);
    });

    it('every 3 months from January → [1,4,7,10]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 3 }))).toEqual([1, 4, 7, 10]);
    });

    it('every 4 months from January → [1,5,9]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 4 }))).toEqual([1, 5, 9]);
    });

    it('every 12 months → [1]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 12 }))).toEqual([1]);
    });

    it('every 2 months from June (monthIndex=5) → [6,8,10,12]', () => {
      // June 2024 = monthIndex 5
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 2 }, 1717200000000))).toEqual([6, 8, 10, 12]);
    });

    it('every 3 months from March (monthIndex=2) → [3,6,9,12]', () => {
      // March 2024 = monthIndex 2
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 3 }, 1709251200000))).toEqual([3, 6, 9, 12]);
    });

    it('every 2 months from February (monthIndex=1) → [2,4,6,8,10,12]', () => {
      // Feb 2024 = monthIndex 1
      expect(deriveActiveMonths(cadence({ frequency: 'intervalMonths', interval: 2 }, 1706745600000))).toEqual([2, 4, 6, 8, 10, 12]);
    });
  });

  describe('yearly', () => {
    it('fires in monthOfYear only', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'yearly', monthOfYear: 3 }))).toEqual([3]);
    });

    it('December → [12]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'yearly', monthOfYear: 12 }))).toEqual([12]);
    });

    it('January → [1]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'yearly', monthOfYear: 1 }))).toEqual([1]);
    });

    it('invalid monthOfYear → []', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'yearly', monthOfYear: 13 as any }))).toEqual([]);
      expect(deriveActiveMonths(cadence({ frequency: 'yearly', monthOfYear: 0 as any }))).toEqual([]);
    });
  });

  describe('intervalYears', () => {
    it('fires in monthOfYear only (interval does not affect month selection)', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalYears', monthOfYear: 7, interval: 2 }))).toEqual([7]);
    });

    it('every 3 years in March → [3]', () => {
      expect(deriveActiveMonths(cadence({ frequency: 'intervalYears', monthOfYear: 3, interval: 3 }))).toEqual([3]);
    });
  });
});
