import { useEffect, useMemo, useState } from 'react';
import {
  Loader,
  SegmentedControl,
  Select,
  Text,
} from '@mantine/core';
import { t } from '../../copy/en';
import { AppLink } from '../../shell/router';
import type { MetricSeries } from '../api';
import { ALL_KINDS, useHealthDataContext } from '../HealthDataProvider';
import {
  METRIC_REGISTRY,
  formatMetricScaled,
  formatScaledDiff,
  type MetricKind,
} from '../metrics';
import {
  RANGE_OPTIONS,
  countPoints,
  latestPoint,
  pointsInRange,
  type RangeKey,
} from '../series';
import { TrendChart } from '../TrendChart';

/**
 * Health Trends page (redesign task 16): metric dropdown over
 * every kind that actually has a series (Weight first, then all
 * composition kinds with data — A9: absent metrics are absent,
 * never placeholdered), the existing
 * range switch (30d/90d/1y/All anchored at the latest measurement),
 * the large chart (same `trend` testid prefix as the former panel
 * card), the recorded-measurements/gap note and sparse/empty
 * states, plus Latest / Change over range / Measurements in range
 * stats computed from the same bucketed series semantics.
 */
export function HealthTrendsPage() {
  const data = useHealthDataContext();
  const [trendRange, setTrendRange] = useState<RangeKey>('90d');
  const {
    loading,
    ready,
    refresh,
    weightSeries,
    compSeries,
    compKindsWithData,
    trendKind,
    setTrendKind,
  } = data;
  // Refresh on entry (provider persists across sections; see
  // HealthSummaryPage) so trends include just-synced weigh-ins.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const metricKinds = useMemo<MetricKind[]>(() => {
    const kinds: MetricKind[] = [];
    if (weightSeries && countPoints(weightSeries) > 0) kinds.push('weight');
    for (const kind of ALL_KINDS) {
      if (kind !== 'weight' && compKindsWithData.includes(kind)) kinds.push(kind);
    }
    return kinds;
  }, [weightSeries, compKindsWithData]);

  const effectiveTrendKind: MetricKind =
    trendKind === 'weight' || compKindsWithData.includes(trendKind) ? trendKind : 'weight';
  const trendSeries: MetricSeries | null =
    effectiveTrendKind === 'weight' ? weightSeries : (compSeries[effectiveTrendKind] ?? null);
  const trendDef = METRIC_REGISTRY[effectiveTrendKind];
  const trendAnchorMs = trendSeries ? (latestPoint(trendSeries.buckets)?.atMs ?? null) : null;

  const stats = useMemo(() => {
    if (!trendSeries) return { latestText: 'Not recorded', changeText: t('health.notEnoughData'), count: 0 };
    const inRange = trendSeries.buckets
      .flatMap((bucket, i) => pointsInRange(bucket, i, trendRange, trendAnchorMs))
      .sort((a, b) => a.atMs - b.atMs);
    const latest = inRange[inRange.length - 1] ?? null;
    const latestText = latest
      ? (formatMetricScaled(trendDef, latest.point.valueScaled, latest.point.originalValue) ?? 'Not recorded')
      : 'Not recorded';
    let changeText = t('health.notEnoughData');
    if (latest) {
      const earliestInBucket = inRange.find((p) => p.bucketIndex === latest.bucketIndex) ?? null;
      if (earliestInBucket && earliestInBucket.point.eventId !== latest.point.eventId) {
        const diff = formatScaledDiff(
          latest.point.valueScaled,
          earliestInBucket.point.valueScaled,
          trendDef.scale,
        );
        if (diff != null) changeText = trendDef.unit ? `${diff} ${trendDef.unit}` : diff;
      }
    }
    return { latestText, changeText, count: inRange.length };
  }, [trendSeries, trendRange, trendAnchorMs, trendDef]);

  if (loading && !ready) {
    return (
      <div className="rz-panel" data-testid="health-panel">
        <div className="rz-loading" data-testid="health-loading">
          <Loader size="sm" />
          <span>{t('health.loading')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="rz-stack" data-testid="health-panel">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">{t('nav.trends')}</h1>
          <p className="rz-page-sub">{t('health.trendNote')}</p>
        </div>
      </div>

      <div className="rz-panel">
        <div className="rz-toolbar" style={{ alignItems: 'center' }}>
          {/* Mantine 9 spreads data-testid onto the readonly combobox
              input itself and keeps a hidden form input beside it; the
              e2e contract addresses the Input WRAPPER (one combobox
              input inside), so the testid lives on wrapperProps. */}
          <Select
            aria-label={t('health.weightTrend')}
            wrapperProps={{ 'data-testid': 'health-trend-metric-select' }}
            data={metricKinds.map((kind) => ({ value: kind, label: METRIC_REGISTRY[kind].label }))}
            value={metricKinds.includes(effectiveTrendKind) ? effectiveTrendKind : null}
            placeholder={METRIC_REGISTRY.weight.label}
            onChange={(v) => {
              if (v) setTrendKind(v as MetricKind);
            }}
            allowDeselect={false}
            maw={240}
            miw={180}
          />
          <div style={{ justifySelf: 'end' }}>
            <SegmentedControl
              aria-label="Trend period"
              data-testid="health-trend-range"
              value={trendRange}
              onChange={(v) => setTrendRange(v as RangeKey)}
              data={RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              size="sm"
            />
          </div>
        </div>
      </div>

      <section className="rz-panel" data-testid="health-trend-card">
        <div className="rz-stack" style={{ gap: 10 }}>
          {trendSeries ? (
            <TrendChart
              def={trendDef}
              buckets={trendSeries.buckets}
              range={trendRange}
              anchorMs={trendAnchorMs}
              testIdPrefix="trend"
            />
          ) : (
            <>
              <Text size="sm" c="dimmed" data-testid="trend-empty">
                No measurements in this period.
              </Text>
              <p className="rz-panel-sub">
                Weigh-ins arrive from your paired scale.{' '}
                <AppLink to="/health/settings" className="rz-link">
                  Open Health settings
                </AppLink>{' '}
                to pair a device or trigger a sync.
              </p>
            </>
          )}
          {trendSeries && countPoints(trendSeries) === 1 && (
            <p className="rz-footnote" data-testid="health-trend-sparse">
              Only one measurement is recorded so far. A trend needs more history.
            </p>
          )}
          {trendSeries?.truncated && (
            <p className="rz-footnote">Showing the most recent 200 values for this metric.</p>
          )}
          {trendSeries && trendSeries.excludedNullUtcPoints > 0 && (
            <p className="rz-footnote" data-testid="health-trend-nullutc-note">
              {trendSeries.excludedNullUtcPoints} value(s) without a UTC timestamp are excluded from
              this trend and from latest values.
            </p>
          )}
        </div>
      </section>

      <div className="rz-stats rz-stats-3">
        <div className="rz-stat" data-testid="health-trend-stat-latest">
          <span className="rz-stat-label">{t('health.statLatest')}</span>
          <span className="rz-stat-value">{stats.latestText}</span>
        </div>
        <div className="rz-stat" data-testid="health-trend-stat-change">
          <span className="rz-stat-label">{t('health.statChange')}</span>
          <span className="rz-stat-value">{stats.changeText}</span>
        </div>
        <div className="rz-stat" data-testid="health-trend-stat-count">
          <span className="rz-stat-label">{t('health.statCount')}</span>
          <span className="rz-stat-value">{stats.count}</span>
        </div>
      </div>
    </div>
  );
}
