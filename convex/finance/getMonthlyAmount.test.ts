import { describe, expect, it } from 'vitest';
import { getMonthlyAmount } from './budgetMath';

describe('getMonthlyAmount', () => {
  it('daily: 10 * 30.44 ≈ 304.4', () => {
    expect(getMonthlyAmount({ frequency: 'daily', amount: 10 })).toBeCloseTo(304.4, 10);
  });

  it('weekly: 50 * 4.33 = 216.5', () => {
    expect(getMonthlyAmount({ frequency: 'weekly', amount: 50 })).toBe(216.5);
  });

  it('semiMonthly: 100 * 2 = 200', () => {
    expect(getMonthlyAmount({ frequency: 'semiMonthly', amount: 100 })).toBe(200);
  });

  it('monthly: passes through', () => {
    expect(getMonthlyAmount({ frequency: 'monthly', amount: 500 })).toBe(500);
  });

  it('intervalMonths 2: 200 / 2 = 100', () => {
    expect(getMonthlyAmount({ frequency: 'intervalMonths', amount: 200, interval: 2 })).toBe(100);
  });

  it('yearly: 1200 / 12 = 100', () => {
    expect(getMonthlyAmount({ frequency: 'yearly', amount: 1200 })).toBe(100);
  });

  it('intervalYears 2: 2400 / 24 = 100', () => {
    expect(getMonthlyAmount({ frequency: 'intervalYears', amount: 2400, interval: 2 })).toBe(100);
  });
});
