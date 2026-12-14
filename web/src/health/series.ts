/**
 * M10.9 series derivations over the bucketed `/health/measurements`
 * contract. Points from different comparability buckets are never
 * merged into one line, a difference is only ever computed inside a
 * single bucket, and ranges are anchored to the latest measurement
 * (not to today) so a stale series does not render as an empty chart.
 */
import type { MeasurementEventSummary, MetricSeries, SeriesBucket, SeriesPoint } from './api';
import { parseInstant } from './time';

/**
 * Newest-first ordering for event lists, mirroring the server
 * contract (measured_at_utc DESC, NULL-UTC last by ingested_at
 * DESC, eventId ASC tie-break). Applied client-side as a guarantee
 * so merged/appended pages can never render oldest-first.
 */
export function compareEventsNewestFirst(
  a: MeasurementEventSummary,
  b: MeasurementEventSummary,
): number {
  const at = parseInstant(a.measuredAtUtc);
  const bt = parseInstant(b.measuredAtUtc);
  if (at && bt) {
    if (at.getTime() !== bt.getTime()) return bt.getTime() - at.getTime();
  } else if (at && !bt) {
    return -1;
  } else if (!at && bt) {
    return 1;
  } else {
    const ai = parseInstant(a.ingestedAt)?.getTime() ?? 0;
    const bi = parseInstant(b.ingestedAt)?.getTime() ?? 0;
    if (ai !== bi) return bi - ai;
  }
  return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
}

export function sortEventsNewestFirst<T extends MeasurementEventSummary>(events: T[]): T[] {
  return [...events].sort(compareEventsNewestFirst);
}

/** Lines break across gaps longer than this instead of implying continuity. */
export const MAX_GAP_MS = 90 * 24 * 60 * 60 * 1000;

export type RangeKey = '30d' | '90d' | '1y' | 'all';

export const RANGE_OPTIONS: { value: RangeKey; label: string; days: number | null }[] = [
  { value: '30d', label: '30 days', days: 30 },
  { value: '90d', label: '90 days', days: 90 },
  { value: '1y', label: '1 year', days: 365 },
  { value: 'all', label: 'All', days: null },
];

export interface TimedPoint {
  point: SeriesPoint;
  atMs: number;
  bucketIndex: number;
}

function timedPoints(bucket: SeriesBucket, bucketIndex: number): TimedPoint[] {
  const out: TimedPoint[] = [];
  for (const point of bucket.points) {
    const date = parseInstant(point.measuredAtUtc);
    if (date) out.push({ point, atMs: date.getTime(), bucketIndex });
  }
  out.sort((a, b) => a.atMs - b.atMs);
  return out;
}

/** Latest point overall (chronological), with its bucket. Null when none. */
export function latestPoint(buckets: SeriesBucket[]): TimedPoint | null {
  let best: TimedPoint | null = null;
  buckets.forEach((bucket, i) => {
    for (const tp of timedPoints(bucket, i)) {
      if (!best || tp.atMs > best.atMs || (tp.atMs === best.atMs && tp.point.eventId > best.point.eventId)) {
        best = tp;
      }
    }
  });
  return best;
}

/**
 * The chronologically previous point across ALL buckets (direct
 * metrics only: weight/impedance are comparable across acquisition
 * paths, so their presentation joins providers into one line —
 * see TrendChart). Null when there is no earlier point.
 */
export function previousPointOverall(buckets: SeriesBucket[], current: TimedPoint): TimedPoint | null {
  let prev: TimedPoint | null = null;
  buckets.forEach((bucket, i) => {
    for (const tp of timedPoints(bucket, i)) {
      if (
        (tp.atMs < current.atMs || (tp.atMs === current.atMs && tp.point.eventId < current.point.eventId)) &&
        (!prev || tp.atMs > prev.atMs || (tp.atMs === prev.atMs && tp.point.eventId > prev.point.eventId))
      ) {
        prev = tp;
      }
    }
  });
  return prev;
}

/**
 * The chronologically previous point in the SAME bucket as `current`
 * (same comparability + normalized unit by construction). Null when
 * the bucket has no earlier point — callers must not fall back to a
 * different bucket.
 */
export function previousInBucket(buckets: SeriesBucket[], current: TimedPoint): TimedPoint | null {
  const pts = timedPoints(buckets[current.bucketIndex], current.bucketIndex);
  let prev: TimedPoint | null = null;
  for (const tp of pts) {
    if (tp.atMs < current.atMs || (tp.atMs === current.atMs && tp.point.eventId < current.point.eventId)) {
      if (!prev || tp.atMs > prev.atMs) prev = tp;
    }
  }
  return prev;
}

export function countPoints(series: MetricSeries | null | undefined): number {
  if (!series) return 0;
  return series.buckets.reduce((n, b) => n + b.points.length, 0);
}

/** Points of one bucket inside the range window anchored at its latest point. */
export function pointsInRange(
  bucket: SeriesBucket,
  bucketIndex: number,
  range: RangeKey,
  anchorMs: number | null,
): TimedPoint[] {
  const pts = timedPoints(bucket, bucketIndex);
  if (range === 'all' || anchorMs == null) return pts;
  const days = RANGE_OPTIONS.find((o) => o.value === range)?.days ?? null;
  if (days == null) return pts;
  const from = anchorMs - days * 24 * 60 * 60 * 1000;
  return pts.filter((tp) => tp.atMs >= from);
}

/** Split ascending points into segments broken at gaps over MAX_GAP_MS. */
export function segmentByGap(points: TimedPoint[], maxGapMs: number = MAX_GAP_MS): TimedPoint[][] {
  const segments: TimedPoint[][] = [];
  for (const tp of points) {
    const current = segments[segments.length - 1];
    if (current && tp.atMs - current[current.length - 1].atMs <= maxGapMs) {
      current.push(tp);
    } else {
      segments.push([tp]);
    }
  }
  return segments;
}

/** All points across buckets, chronological. Buckets stay distinguishable. */
export function allTimedPoints(series: MetricSeries): TimedPoint[] {
  const out: TimedPoint[] = [];
  series.buckets.forEach((bucket, i) => out.push(...timedPoints(bucket, i)));
  out.sort((a, b) => a.atMs - b.atMs);
  return out;
}
