import { describe, expect, it } from 'vitest';
import { bucketLabel, chartDomain, tickValues } from './TrendChart';
import type { SeriesBucket } from './api';

describe('trend chart geometry', () => {
  it('pads the value domain without collapsing a flat series', () => {
    const d = chartDomain([80, 82]);
    expect(d.min).toBeLessThan(80);
    expect(d.max).toBeGreaterThan(82);
    const flat = chartDomain([80]);
    expect(flat.max).toBeGreaterThan(flat.min);
    expect(flat.min).toBeLessThan(80);
  });

  it('spreads ticks evenly', () => {
    expect(tickValues(0, 9, 4)).toEqual([0, 3, 6, 9]);
  });
});

describe('bucket labels', () => {
  function bucket(partial: Partial<SeriesBucket['bucket']>): SeriesBucket {
    return {
      bucket: {
        valueClass: 'direct', calculationLocation: 'none', calculatorId: 'none',
        decoderId: 'okok_parser_ios', originSystem: 'okok', deviceClassReported: null,
        normalizedUnit: 'kg', normalizationVersion: 'v1', provenanceEpoch: 'stamped',
        snapshotDisposition: 'complete_for_source', ...partial,
      },
      points: [],
    };
  }

  it('humanizes known provenance without raw ids', () => {
    expect(bucketLabel(bucket({}))).toBe('Measured by the scale');
    expect(bucketLabel(bucket({ valueClass: 'client_calculated', calculatorId: 'okok_v2lib_ios_port' })))
      .toBe('Calculated by the scale app · scale-app calculation');
    expect(bucketLabel(bucket({ valueClass: 'client_calculated', calculatorId: 'some_new_calc' })))
      .toBe('Calculated by the scale app');
    expect(bucketLabel(bucket({ provenanceEpoch: 'legacy' }))).toContain('legacy');
    // Buckets differing only by device class / snapshot must not
    // collapse into identical labels.
    expect(bucketLabel(bucket({ deviceClassReported: 'OKOK V11' }))).toContain('OKOK V11');
    expect(bucketLabel(bucket({ snapshotDisposition: 'missing' }))).toContain('no profile snapshot');
    expect(bucketLabel(bucket({ decoderId: 'unknown_legacy' }))).toContain('legacy');
  });
});
