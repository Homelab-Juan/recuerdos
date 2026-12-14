import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Group,
  Loader,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { t } from '../../copy/en';
import type { MetricSeries } from '../api';
import { useHealthDataContext } from '../HealthDataProvider';
import {
  METRIC_REGISTRY,
  PROMINENT_COMPOSITION,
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
 * Health Trends page (redesign task 16): metric chips (Weight +
 * prominent composition metrics that actually have a series — A9:
 * absent metrics are absent, never placeholdered), the existing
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

  const chipKinds = useMemo<MetricKind[]>(() => {
    const kinds: MetricKind[] = [];
    if (weightSeries && countPoints(weightSeries) > 0) kinds.push('weight');
    for (const kind of PROMINENT_COMPOSITION) {
      if (compKindsWithData.includes(kind)) kinds.push(kind);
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
    if (!trendSeries) return { latestText: '—', changeText: t('health.notEnoughData'), count: 0 };
    const inRange = trendSeries.buckets
      .flatMap((bucket, i) => pointsInRange(bucket, i, trendRange, trendAnchorMs))
      .sort((a, b) => a.atMs - b.atMs);
    const latest = inRange[inRange.length - 1] ?? null;
    const latestText = latest
      ? (formatMetricScaled(trendDef, latest.point.valueScaled, latest.point.originalValue) ?? '—')
      : '—';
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
      <Card withBorder padding="md" data-testid="health-panel">
        <Group gap="sm" data-testid="health-loading">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">{t('health.loading')}</Text>
        </Group>
      </Card>
    );
  }

  return (
    <Stack gap="md" data-testid="health-panel">
      <Stack gap={0}>
        <Title order={1}>{t('nav.trends')}</Title>
        <Text size="sm" c="dimmed">
          {t('health.trendNote')}
        </Text>
      </Stack>

      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Group gap="xs" wrap="wrap" aria-label={t('health.weightTrend')}>
          {chipKinds.map((kind) => {
            const active = effectiveTrendKind === kind;
            return (
              <Button
                key={kind}
                size="sm"
                radius="xl"
                variant="light"
                aria-pressed={active}
                data-testid={`health-trend-chip-${kind}`}
                onClick={() => setTrendKind(kind)}
                style={{
                  backgroundColor: active ? 'var(--rz-surface-2)' : 'transparent',
                  color: active ? 'var(--rz-text)' : 'var(--rz-text-soft)',
                  border: `1px solid ${active ? 'var(--rz-accent)' : 'var(--rz-border)'}`,
                  fontWeight: active ? 600 : 500,
                }}
              >
                {METRIC_REGISTRY[kind].label}
              </Button>
            );
          })}
        </Group>
        <SegmentedControl
          aria-label="Trend period"
          data-testid="health-trend-range"
          value={trendRange}
          onChange={(v) => setTrendRange(v as RangeKey)}
          data={RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          size="sm"
        />
      </Group>

      <Card withBorder padding="md" radius="lg" data-testid="health-trend-card">
        <Stack gap="sm">
          {trendSeries ? (
            <TrendChart
              def={trendDef}
              buckets={trendSeries.buckets}
              range={trendRange}
              anchorMs={trendAnchorMs}
              testIdPrefix="trend"
            />
          ) : (
            <Text size="sm" c="dimmed" data-testid="trend-empty">No measurements in this period.</Text>
          )}
          {trendSeries && countPoints(trendSeries) === 1 && (
            <Text size="sm" c="dimmed" data-testid="health-trend-sparse">
              Only one measurement is recorded so far — a trend needs more history.
            </Text>
          )}
          {trendSeries?.truncated && (
            <Text size="xs" c="dimmed">Showing the most recent 200 values for this metric.</Text>
          )}
          {trendSeries && trendSeries.excludedNullUtcPoints > 0 && (
            <Text size="xs" c="dimmed" data-testid="health-trend-nullutc-note">
              {trendSeries.excludedNullUtcPoints} value(s) without a UTC timestamp are excluded from
              this trend and from latest values.
            </Text>
          )}
        </Stack>
      </Card>

      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
        <Card withBorder padding="md" radius="lg" data-testid="health-trend-stat-latest">
          <Stack gap={2}>
            <Text size="sm" c="dimmed">{t('health.statLatest')}</Text>
            <Text fw={700} size="xl">{stats.latestText}</Text>
          </Stack>
        </Card>
        <Card withBorder padding="md" radius="lg" data-testid="health-trend-stat-change">
          <Stack gap={2}>
            <Text size="sm" c="dimmed">{t('health.statChange')}</Text>
            <Text fw={700} size="xl">{stats.changeText}</Text>
          </Stack>
        </Card>
        <Card withBorder padding="md" radius="lg" data-testid="health-trend-stat-count">
          <Stack gap={2}>
            <Text size="sm" c="dimmed">{t('health.statCount')}</Text>
            <Text fw={700} size="xl">{stats.count}</Text>
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
