import { describe, expect, it } from 'vitest';
import type { MeasurementEventSummary, MetricSeries, SeriesBucket } from './api';
import {
  countPoints,
  latestPoint,
  pointsInRange,
  previousInBucket,
  previousPointOverall,
  segmentByGap,
  sortEventsNewestFirst,
  type TimedPoint,
} from './series';

function bucket(calculatorId: string, points: { id: string; at: string; scaled: number }[]): SeriesBucket {
  return {
    bucket: {
      valueClass: 'direct', calculationLocation: 'none', calculatorId, decoderId: 'okok_parser_ios',
      originSystem: 'okok', deviceClassReported: 'OKOK C0', normalizedUnit: 'kg',
      normalizationVersion: 'v1', provenanceEpoch: 'stamped', snapshotDisposition: 'complete_for_source',
    },
    points: points.map((p) => ({
      eventId: p.id, measuredAtUtc: p.at, valueScaled: p.scaled,
      originalValue: String(p.scaled), originalUnit: 'kg',
    })),
  };
}

const twoBuckets: SeriesBucket[] = [
  bucket('none', [
    { id: 'e1', at: '2026-01-01T07:00:00Z', scaled: 80000 },
    { id: 'e2', at: '2026-01-10T07:00:00Z', scaled: 81000 },
  ]),
  bucket('other', [
    { id: 'e3', at: '2026-01-20T07:00:00Z', scaled: 90000 },
  ]),
];

describe('series bucket derivations', () => {
  it('finds the chronological latest point across buckets', () => {
    const latest = latestPoint(twoBuckets);
    expect(latest?.point.eventId).toBe('e3');
    expect(latest?.bucketIndex).toBe(1);
    expect(latestPoint([])).toBeNull();
  });

  it('only compares within the same bucket (no cross-bucket baseline)', () => {
    const latest = latestPoint(twoBuckets)!;
    // e3 is alone in its bucket: no comparable previous point exists,
    // even though e2 is earlier in another bucket.
    expect(previousInBucket(twoBuckets, latest)).toBeNull();

    const e2 = latestPoint([twoBuckets[0]])!.point.eventId;
    const latest0 = latestPoint([twoBuckets[0]])!;
    expect(e2).toBe('e2');
    expect(previousInBucket([twoBuckets[0]], latest0)?.point.eventId).toBe('e1');
  });

  it('finds the previous point across buckets for direct metrics (joined line)', () => {
    const latest = latestPoint(twoBuckets)!; // e3, alone in bucket 1
    expect(previousPointOverall(twoBuckets, latest)?.point.eventId).toBe('e2');
    const latest0 = latestPoint([twoBuckets[0]])!;
    expect(previousPointOverall([twoBuckets[0]], latest0)?.point.eventId).toBe('e1');
    const earliest = latestPoint([twoBuckets[0]])!.point.eventId === 'e2'
      ? { atMs: Date.parse('2026-01-01T07:00:00Z'), bucketIndex: 0, point: twoBuckets[0].points[0] }
      : null;
    expect(previousPointOverall(twoBuckets, earliest as TimedPoint)).toBeNull();
  });

  it('anchors range windows at the latest point, not today', () => {
    const b = bucket('none', [
      { id: 'old', at: '2025-01-01T07:00:00Z', scaled: 70000 },
      { id: 'mid', at: '2026-01-01T07:00:00Z', scaled: 79000 },
      { id: 'new', at: '2026-01-20T07:00:00Z', scaled: 80000 },
    ]);
    const anchor = Date.parse('2026-01-20T07:00:00Z');
    const ids = (pts: TimedPoint[]) => pts.map((p) => p.point.eventId);
    expect(ids(pointsInRange(b, 0, '30d', anchor))).toEqual(['mid', 'new']);
    expect(ids(pointsInRange(b, 0, '1y', anchor))).toEqual(['mid', 'new']);
    expect(ids(pointsInRange(b, 0, 'all', anchor))).toEqual(['old', 'mid', 'new']);
    expect(ids(pointsInRange(b, 0, '30d', null))).toEqual(['old', 'mid', 'new']);
  });

  it('breaks segments at long gaps instead of implying continuity', () => {
    const b = bucket('none', [
      { id: 'a', at: '2026-01-01T07:00:00Z', scaled: 1 },
      { id: 'b', at: '2026-01-15T07:00:00Z', scaled: 2 },
      { id: 'c', at: '2026-08-01T07:00:00Z', scaled: 3 },
    ]);
    const pts = pointsInRange(b, 0, 'all', null);
    expect(segmentByGap(pts).map((s) => s.map((p) => p.point.eventId))).toEqual([['a', 'b'], ['c']]);
    expect(segmentByGap([])).toEqual([]);
  });
});

describe('series fixtures shape', () => {
  it('counts points across buckets and tolerates absent series', () => {
    const series: MetricSeries = {
      kind: 'weight', canonicalUnit: 'kg', buckets: twoBuckets, truncated: false,
      excludedNullUtcPoints: 0,
    };
    expect(countPoints(series)).toBe(3);
    expect(countPoints(null)).toBe(0);
    expect(countPoints(undefined)).toBe(0);
  });
});

describe('event ordering (newest first)', () => {
  const ev = (
    eventId: string,
    measuredAtUtc: string | null,
    ingestedAt: string,
  ): MeasurementEventSummary =>
    ({
      eventId,
      measuredAtUtc,
      ingestedAt,
      measuredLocal: null,
      measuredTimezone: null,
      measuredOffsetSeconds: null,
      timeBasis: 'instant_reported',
      derivationStatus: 'none_known',
      contractVersion: '1.0',
      provenanceEpoch: 'cloud',
      deviceClassReported: null,
      values: [],
    }) as MeasurementEventSummary;

  it('sorts by measured time descending, NULL-UTC last by ingest time', () => {
    const input = [
      ev('a', '2026-01-10T07:00:00Z', '2026-01-10T08:00:00Z'),
      ev('b', null, '2026-03-01T08:00:00Z'),
      ev('c', '2026-02-01T07:00:00Z', '2026-02-01T08:00:00Z'),
      ev('d', null, '2026-01-15T08:00:00Z'),
    ];
    expect(sortEventsNewestFirst(input).map((e) => e.eventId)).toEqual(['c', 'a', 'b', 'd']);
    expect(input.map((e) => e.eventId)).toEqual(['a', 'b', 'c', 'd']);
  });
});
