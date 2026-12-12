import { describe, expect, it } from 'vitest';
import { formatMinor, parseAmountToMinor, todayLocalDate } from './money';

describe('formatMinor', () => {
  it('formats zero, cents and negatives', () => {
    expect(formatMinor(0)).toBe('0,00 €');
    expect(formatMinor(5)).toBe('0,05 €');
    expect(formatMinor(-8240)).toBe('-82,40 €');
    expect(formatMinor(250000)).toBe('2.500,00 €');
  });

  it('groups thousands without floats', () => {
    expect(formatMinor(123456789)).toBe('1.234.567,89 €');
    expect(formatMinor(9007199254740991)).toBe('90.071.992.547.409,91 €');
  });

  it('rejects non-safe integers', () => {
    expect(() => formatMinor(1.5)).toThrow();
    expect(() => formatMinor(Number.MAX_SAFE_INTEGER + 2)).toThrow();
  });
});

describe('parseAmountToMinor', () => {
  it('parses plain and decimal forms', () => {
    expect(parseAmountToMinor('12')).toBe(1200);
    expect(parseAmountToMinor('12.3')).toBe(1230);
    expect(parseAmountToMinor('12,34')).toBe(1234);
    expect(parseAmountToMinor('-5.00')).toBe(-500);
    expect(parseAmountToMinor('12 €')).toBe(1200);
  });

  it('parses grouped forms in both locales', () => {
    expect(parseAmountToMinor('1.234,56')).toBe(123456);
    expect(parseAmountToMinor('1,234.56')).toBe(123456);
    expect(parseAmountToMinor('1.234')).toBe(123400);
  });

  it('rejects junk, excess precision and overflow', () => {
    expect(() => parseAmountToMinor('abc')).toThrow();
    expect(() => parseAmountToMinor('')).toThrow();
    expect(() => parseAmountToMinor('1.2345')).toThrow();
    expect(() => parseAmountToMinor('99999999999999999')).toThrow();
  });

  it('round-trips through formatMinor', () => {
    expect(formatMinor(parseAmountToMinor('82,40'))).toBe('82,40 €');
    expect(formatMinor(parseAmountToMinor('-0.05'))).toBe('-0,05 €');
  });
});

describe('todayLocalDate', () => {
  it('uses local components', () => {
    const d = new Date(2026, 0, 5, 23, 59);
    expect(todayLocalDate(d)).toBe('2026-01-05');
  });
});
