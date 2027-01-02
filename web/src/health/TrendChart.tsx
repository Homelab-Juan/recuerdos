/**
 * M10.9 focused SVG trend chart for ONE metric series at a time.
 * Deliberately not a generic chart framework: points come from the
 * bucketed series contract and are drawn per comparability bucket
 * (never connected across buckets), with lines broken across long
 * gaps. Exception (owner-directed): DIRECT metrics (weight,
 * impedance) are comparable across acquisition paths, so their
 * buckets join into ONE line regardless of provider. Calculated
 * and index metrics stay per-bucket. Floats are used only for
 * pixel geometry and interpolated axis ticks (display only);
 * every data label is formatted from the exact stored scaled
 * integers.
 */
import { useMemo, useState } from 'react';
import { Stack, Text } from '@mantine/core';
import type { SeriesBucket } from './api';
import { formatDecimalText, formatMetricScaled, valueClassLabel, type MetricDef } from './metrics';
import { pointsInRange, segmentByGap, type RangeKey, type TimedPoint } from './series';
import { formatDateInViewerZone, formatInstantInViewerZone } from './time';

const W = 640;
const H = 240;
const PAD = { left: 52, right: 16, top: 14, bottom: 30 };
const STROKES = [
  'var(--rz-chart-1)',
  'var(--rz-chart-2)',
  'var(--rz-chart-3)',
  'var(--rz-chart-4)',
];
const DASHES = ['', '7 5', '2 4', '11 4 2 4'];

export function chartDomain(values: number[]): { min: number; max: number } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const pad = span > 0 ? span * 0.15 : Math.abs(max) * 0.05 || 1;
  return { min: min - pad, max: max + pad };
}

export function tickValues(min: number, max: number, count = 4): number[] {
  if (count < 2) return [min];
  return Array.from({ length: count }, (_, i) => min + ((max - min) * i) / (count - 1));
}

function tickLabel(value: number): string {
  // Axis ticks are display-only interpolations: cap at two decimals
  // like every other metric value (see metrics.ts formatters).
  return formatDecimalText(value.toFixed(2)) ?? String(value);
}

/**
 * Human bucket label from comparability fields (raw ids never
 * shown). Distinguishes buckets by every field a user can meaningfully
 * see: value class, known calculator/decoder provenance, device
 * class, snapshot presence and legacy epoch.
 */
export function bucketLabel(bucket: SeriesBucket): string {
  const b = bucket.bucket;
  const parts = [valueClassLabel(b.valueClass)];
  if (b.calculatorId === 'okok_v2lib_ios_port') parts.push('scale-app calculation');
  else if (b.calculatorId === 'unknown_legacy') parts.push('legacy record');
  if (b.decoderId === 'unknown_legacy') parts.push('legacy record');
  if (b.deviceClassReported) parts.push(`(${b.deviceClassReported})`);
  if (b.snapshotDisposition === 'missing') parts.push('no profile snapshot');
  if (b.provenanceEpoch === 'legacy') parts.push('legacy record');
  return [...new Set(parts)].join(' · ');
}

interface Segment {
  key: string;
  bucketIndex: number;
  label: string;
  points: TimedPoint[];
}

export interface TrendChartProps {
  def: MetricDef;
  buckets: SeriesBucket[];
  range: RangeKey;
  /** Latest measurement time overall; ranges anchor here. */
  anchorMs: number | null;
  /** Test hook prefix, e.g. "weight-trend". */
  testIdPrefix: string;
}

export function TrendChart({ def, buckets, range, anchorMs, testIdPrefix }: TrendChartProps) {
  const isDirect = def.valueClass === 'direct';
  const segments = useMemo<Segment[]>(() => {
    const out: Segment[] = [];
    if (isDirect) {
      // Joined line across providers/buckets for direct metrics.
      const merged = buckets
        .flatMap((bucket, bucketIndex) => pointsInRange(bucket, bucketIndex, range, anchorMs))
        .sort((a, b) => a.atMs - b.atMs || (a.point.eventId < b.point.eventId ? -1 : 1));
      segmentByGap(merged).forEach((seg, si) => {
        if (seg.length > 0) {
          out.push({ key: `direct-${si}`, bucketIndex: 0, label: valueClassLabel(def.valueClass), points: seg });
        }
      });
      return out;
    }
    buckets.forEach((bucket, bucketIndex) => {
      const pts = pointsInRange(bucket, bucketIndex, range, anchorMs);
      segmentByGap(pts).forEach((seg, si) => {
        if (seg.length > 0) {
          out.push({ key: `${bucketIndex}-${si}`, bucketIndex, label: bucketLabel(bucket), points: seg });
        }
      });
    });
    return out;
  }, [buckets, range, anchorMs, isDirect, def.valueClass]);

  const allPoints = useMemo(() => segments.flatMap((s) => s.points), [segments]);
  const latest = useMemo(() => {
    let best: TimedPoint | null = null;
    for (const p of allPoints) if (!best || p.atMs > best.atMs) best = p;
    return best;
  }, [allPoints]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = useMemo(() => {
    if (selectedKey) {
      const found = allPoints.find((p) => `${p.point.eventId}-${p.atMs}` === selectedKey);
      if (found) return found;
    }
    return latest;
  }, [selectedKey, allPoints, latest]);

  const bucketCount = isDirect ? 1 : new Set(allPoints.map((p) => p.bucketIndex)).size;

  const geometry = useMemo(() => {
    if (allPoints.length === 0) return null;
    const values = allPoints.map((p) => p.point.valueScaled / def.scale);
    const yDomain = chartDomain(values);
    let minAt = Math.min(...allPoints.map((p) => p.atMs));
    let maxAt = Math.max(...allPoints.map((p) => p.atMs));
    if (maxAt - minAt < 24 * 60 * 60 * 1000) {
      const mid = (minAt + maxAt) / 2;
      minAt = mid - 12 * 60 * 60 * 1000;
      maxAt = mid + 12 * 60 * 60 * 1000;
    }
    const x = (at: number) =>
      PAD.left + ((at - minAt) / (maxAt - minAt)) * (W - PAD.left - PAD.right);
    const y = (v: number) =>
      PAD.top + ((yDomain.max - v) / (yDomain.max - yDomain.min)) * (H - PAD.top - PAD.bottom);
    return { yDomain, minAt, maxAt, x, y };
  }, [allPoints, def.scale]);

  if (!geometry || allPoints.length === 0) {
    return (
      <Text size="sm" c="dimmed" data-testid={`${testIdPrefix}-empty`}>
        No measurements in this period.
      </Text>
    );
  }

  const { yDomain, x, y } = geometry;
  const ticks = tickValues(yDomain.min, yDomain.max, 4);
  const sorted = [...allPoints].sort((a, b) => a.atMs - b.atMs);
  const xTicks = [sorted[0], sorted[Math.floor(sorted.length / 2)], sorted[sorted.length - 1]];
  const uniqueXTicks = xTicks.filter((t, i, arr) => arr.findIndex((o) => o.atMs === t.atMs) === i);
  const selectedSegment = selected
    ? segments.find((s) => s.points.includes(selected))
    : undefined;

  return (
    <Stack gap="xs">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="group"
        aria-label={`${def.label} trend chart, ${allPoints.length} measurements`}
        data-testid={`${testIdPrefix}-chart`}
        className="rz-trend-svg"
        style={{ display: 'block', overflow: 'visible' }}
      >
        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)}
              stroke="var(--rz-grid)" strokeWidth={0.75} strokeDasharray="2 3"
            />
            <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" fontSize="13" fill="var(--rz-text-muted)">
              {tickLabel(t)}
            </text>
          </g>
        ))}
        <line
          x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom}
          stroke="var(--rz-border-strong)" strokeWidth={1}
        />
        {uniqueXTicks.map((t) => (
          <text
            key={t.atMs} x={x(t.atMs)} y={H - 8} textAnchor="middle" fontSize="13"
            fill="var(--rz-text-muted)"
          >
            {formatDateInViewerZone(t.point.measuredAtUtc) ?? ''}
          </text>
        ))}
        {segments.map((seg) => {
          const color = STROKES[seg.bucketIndex % STROKES.length];
          const dash = DASHES[seg.bucketIndex % DASHES.length];
          const linePoints = seg.points
            .map((p) => `${x(p.atMs)},${y(p.point.valueScaled / def.scale)}`)
            .join(' ');
          return (
            <g key={seg.key}>
              {seg.points.length > 1 && (
                <polyline
                  points={linePoints} fill="none" stroke={color} strokeWidth={2}
                  strokeDasharray={dash || undefined} strokeLinejoin="round" strokeLinecap="round"
                />
              )}
              {seg.points.map((p) => {
                const label = `${def.label} ${formatMetricScaled(def, p.point.valueScaled, p.point.originalValue) ?? ''} on ${formatInstantInViewerZone(p.point.measuredAtUtc) ?? ''}`;
                const isSelected = selected === p;
                return (
                  <circle
                    key={`${p.point.eventId}-${p.atMs}`}
                    cx={x(p.atMs)} cy={y(p.point.valueScaled / def.scale)}
                    r={isSelected ? 6.5 : 4.5}
                    fill={color} stroke="var(--rz-surface)" strokeWidth={isSelected ? 2 : 1}
                    // Focus or tap selects the point (its label is announced
                    // and shown in the caption). Capped so a 200-point series
                    // does not create 200 tab stops.
                    tabIndex={allPoints.length <= 50 ? 0 : -1}
                    aria-label={label}
                    data-testid={`${testIdPrefix}-point`}
                    style={{ cursor: 'pointer' }}
                    onFocus={() => setSelectedKey(`${p.point.eventId}-${p.atMs}`)}
                    onClick={() => setSelectedKey(`${p.point.eventId}-${p.atMs}`)}
                  >
                    <title>{label}</title>
                  </circle>
                );
              })}
            </g>
          );
        })}
      </svg>

      {selected && (
        <p className="rz-trend-caption" data-testid={`${testIdPrefix}-selected`}>
          <span>{formatInstantInViewerZone(selected.point.measuredAtUtc) ?? ''}</span>
          <strong>
            {formatMetricScaled(def, selected.point.valueScaled, selected.point.originalValue) ?? 'Not recorded'}
          </strong>
          {bucketCount > 1 && selectedSegment && <span>{selectedSegment.label}</span>}
        </p>
      )}

      {bucketCount > 1 && (
        <Stack gap={4} data-testid={`${testIdPrefix}-buckets`}>
          {buckets.map((b, i) => {
            const has = segments.some((s) => s.bucketIndex === i);
            if (!has) return null;
            return (
              <div key={i} className="rz-trend-legend">
                <svg width="30" height="10" aria-hidden="true" style={{ flexShrink: 0 }}>
                  <line
                    x1="1" x2="29" y1="5" y2="5"
                    stroke={STROKES[i % STROKES.length]}
                    strokeWidth="2"
                    strokeDasharray={DASHES[i % DASHES.length] || undefined}
                    strokeLinecap="round"
                  />
                </svg>
                <span>{bucketLabel(b)} (shown separately, never combined)</span>
              </div>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}
