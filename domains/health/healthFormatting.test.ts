import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from './healthFormatting';

describe('formatDate', () => {
  it('always includes the year for a valid day key', () => {
    const formatted = formatDate('2026-07-16');
    expect(formatted).toContain('2026');
    expect(formatted.toLowerCase()).toMatch(/jul|07|16/);
  });

  it('returns the raw key when the day key is invalid', () => {
    expect(formatDate('not-a-date')).toBe('not-a-date');
    expect(formatDate('2026-7-16')).toBe('2026-7-16');
  });

  it('does not end with a bare comma when year is present', () => {
    const formatted = formatDate('2026-07-16');
    expect(formatted.trim().endsWith(',')).toBe(false);
  });
});

describe('formatDateTime', () => {
  it('includes the year for a valid timestamp', () => {
    const ts = new Date('2026-07-16T15:30:00').getTime();
    const formatted = formatDateTime(ts);
    expect(formatted).toContain('2026');
    expect(formatted).toMatch(/\d{2}:\d{2}/);
  });
});
