import { describe, expect, it } from 'vitest';
import { describeMeasurementTime, formatRecordedLocal, formatInstantInViewerZone } from './time';

describe('recorded local time formatting (no reinterpretation)', () => {
  it('formats wall-clock components verbatim on DST transition dates', () => {
    // 2026-03-29 is the Europe/Madrid spring-forward: 02:30 does not exist.
    expect(formatRecordedLocal('2026-03-29T02:30:00')).toBe('29 Mar 2026, 02:30');
    // 2026-10-25 fall-back ambiguous hour: still shown as recorded.
    expect(formatRecordedLocal('2026-10-25T02:30:00')).toBe('25 Oct 2026, 02:30');
    expect(formatRecordedLocal('2026-01-15T07:30:00')).toBe('15 Jan 2026, 07:30');
    expect(formatRecordedLocal('2026-01-05 07:05')).toBe('5 Jan 2026, 07:05');
  });

  it('rejects non-local-text input instead of guessing', () => {
    expect(formatRecordedLocal(null)).toBeNull();
    expect(formatRecordedLocal('')).toBeNull();
    expect(formatRecordedLocal('15/01/2026')).toBeNull();
    expect(formatRecordedLocal('2026-13-40T07:30:00')).toBeNull();
    expect(formatRecordedLocal('2026-02-31T99:99:00')).toBeNull();
    expect(formatRecordedLocal('2026-01-15T07:60:00')).toBeNull();
  });
});

describe('describeMeasurementTime', () => {
  it('shows the UTC instant in the viewer zone plus recorded context', () => {
    const d = describeMeasurementTime({
      measuredAtUtc: '2026-01-15T07:30:00Z',
      measuredLocal: '2026-01-15T08:30:00',
      measuredTimezone: 'Europe/Madrid',
      derivationStatus: 'derived',
      ingestedAt: '2026-01-15T07:31:00Z',
    });
    expect(d.primary).toContain('2026');
    expect(d.recorded).toBe('Recorded 15 Jan 2026, 08:30 (Europe/Madrid)');
    expect(d.note).toBeUndefined();
  });

  it('shows recorded local time as-is when no UTC instant exists (DST gap)', () => {
    const d = describeMeasurementTime({
      measuredAtUtc: null,
      measuredLocal: '2026-03-29T02:30:00',
      measuredTimezone: 'Europe/Madrid',
      derivationStatus: 'dst_gap',
      ingestedAt: '2026-03-29T01:05:00Z',
    });
    expect(d.primary).toBe('29 Mar 2026, 02:30 (Europe/Madrid)');
    expect(d.note).toContain('daylight-saving gap');
  });

  it('falls back to reception time only when no measurement time exists', () => {
    const d = describeMeasurementTime({
      measuredAtUtc: null,
      measuredLocal: null,
      measuredTimezone: null,
      derivationStatus: 'none_known',
      ingestedAt: '2026-01-15T07:31:00Z',
    });
    expect(d.primary).toContain('Received');
    expect(d.primary).toContain('2026');
  });

  it('flags ambiguous recorded times', () => {
    const d = describeMeasurementTime({
      measuredAtUtc: null,
      measuredLocal: '2026-10-25T02:30:00',
      measuredTimezone: 'Europe/Madrid',
      derivationStatus: 'dst_ambiguous',
      ingestedAt: null,
    });
    expect(d.note).toContain('occurred twice');
  });
});

describe('viewer-zone instant formatting', () => {
  it('renders a valid instant and rejects invalid input', () => {
    expect(formatInstantInViewerZone('2026-01-15T07:30:00Z')).toContain('2026');
    expect(formatInstantInViewerZone('not-a-date')).toBeNull();
    expect(formatInstantInViewerZone(null)).toBeNull();
  });
});
