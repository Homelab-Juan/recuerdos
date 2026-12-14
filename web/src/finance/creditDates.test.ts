import { describe, expect, it } from 'vitest';
import {
  adjustCloseWeekend,
  effectiveCloseForMonth,
  nextEffectiveCloseAfter,
  nextEffectiveCloseOnOrAfter,
  scheduledPaymentDate,
} from './creditDates';

describe('credit billing calendar (mirror of the Go engine)', () => {
  it('applies the next-Monday weekend rule', () => {
    // 2026-12-26 is a Saturday, 27 a Sunday, 28 a Monday.
    expect(effectiveCloseForMonth(2026, 12, 26)).toBe('2026-12-28');
    expect(effectiveCloseForMonth(2026, 12, 27)).toBe('2026-12-28');
    expect(effectiveCloseForMonth(2026, 12, 28)).toBe('2026-12-28');
    expect(effectiveCloseForMonth(2026, 12, 25)).toBe('2026-12-25'); // Friday
    expect(effectiveCloseForMonth(2026, 1, 31)).toBe('2026-02-02'); // Sat 31 -> Mon Feb 2
    expect(adjustCloseWeekend('2026-05-31')).toBe('2026-06-01'); // Sunday -> Monday
  });

  it('clamps to month end in short months and leap years', () => {
    expect(effectiveCloseForMonth(2024, 2, 31)).toBe('2024-02-29'); // leap, Thursday
    expect(effectiveCloseForMonth(2026, 2, 31)).toBe('2026-03-02'); // Sat Feb 28 -> Mon
    expect(effectiveCloseForMonth(2026, 4, 31)).toBe('2026-04-30');
  });

  it('never lands an effective close on a weekend for any closing day', () => {
    for (let day = 1; day <= 31; day++) {
      for (let m = 1; m <= 12; m++) {
        const eff = effectiveCloseForMonth(2026, m, day);
        const wd = new Date(`${eff}T00:00:00Z`).getUTCDay();
        expect(wd).not.toBe(0);
        expect(wd).not.toBe(6);
      }
    }
  });

  it('adds payment delay in calendar days without weekend adjustment', () => {
    // Spec example: Mon 28 Dec 2026 + 5 days = Sat 2 Jan 2027.
    expect(scheduledPaymentDate('2026-12-28', 5)).toBe('2027-01-02');
    expect(scheduledPaymentDate('2026-01-30', 3)).toBe('2026-02-02');
    expect(scheduledPaymentDate('2026-12-28', 0)).toBe('2026-12-28');
  });

  it('rolls consecutive cycles across months and years', () => {
    expect(nextEffectiveCloseAfter('2026-12-28', 26)).toBe('2027-01-26');
    expect(nextEffectiveCloseOnOrAfter('2026-02-01', 31)).toBe('2026-02-02');
    expect(nextEffectiveCloseOnOrAfter('2026-12-27', 26)).toBe('2026-12-28');
    let prev = '2026-11-25';
    for (let i = 0; i < 24; i++) {
      const next = nextEffectiveCloseAfter(prev, 26);
      expect(next > prev).toBe(true);
      prev = next;
    }
  });
});
