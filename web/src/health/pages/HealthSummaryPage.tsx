import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { ApiError } from '../../auth/client';
import { t } from '../../copy/en';
import { AppLink } from '../../shell/router';
import {
  fetchMeasurementEventDetail,
  type MeasurementEventDetail,
} from '../api';
import { errMessage, is401, useHealthDataContext } from '../HealthDataProvider';
import { MeasurementDetail, MeasurementRow } from '../HealthPanel';
import {
  METRIC_REGISTRY,
  formatMetricScaled,
  valueClassLabel,
} from '../metrics';
import { latestPoint } from '../series';
import { describeMeasurementTime, formatDateInViewerZone, formatInstantInViewerZone } from '../time';
import { TrendChart } from '../TrendChart';

/**
 * Health Summary page (redesign task 15; extraction of the former
 * dashboard sections). Reads HealthDataProvider (task 04). Trend
 * links preselect the metric in provider state and navigate to
 * /health/trends (param-free routes, D1); they render only for
 * metrics the API returned a series for (A9). Measurement detail
 * is still inline here interim — it becomes a sheet in task 17.
 */
export function HealthSummaryPage({
  onSessionExpired,
  onOpenSettings,
}: {
  onSessionExpired: (reason: string) => void;
  onOpenSettings?: () => void;
}) {
  const {
    loading,
    ready,
    error,
    device,
    deviceUnknown,
    events,
    weightSeries,
    compSeries,
    compFailedKinds,
    refresh,
    latestW,
    prevW,
    latestEvent,
    hasMeasurements,
    nullUtcWeightCount,
    eventsHaveComposition,
    prominentCards,
    secondaryWithData,
    anyComposition,
    trendKind,
    setTrendKind,
    latestWeightExact,
    diffText,
  } = useHealthDataContext();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MeasurementEventDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);

  // Detail fetch (on selection only; never N+1 for lists) — interim
  // inline detail, same semantics as the former panel.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    void fetchMeasurementEventDetail(selectedId)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (is401(e)) {
          onSessionExpired('Your session has expired or was revoked. Please log in again.');
        } else if (e instanceof ApiError && e.status === 404) {
          setDetailError('This measurement is no longer available.');
        } else {
          setDetailError(errMessage(e));
        }
      })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, onSessionExpired]);

  useEffect(() => {
    if (selectedId) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [selectedId, detailLoading]);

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

  const pillText = deviceUnknown
    ? t('health.deviceStatusUnavailable')
    : !device?.paired
      ? t('health.noScalePaired')
      : !device.credentialActive
        ? t('health.repairNeeded')
        : device.lastUsedAt
          ? `${t('health.scalePaired')} · ${t('health.activeAt', { when: formatDateInViewerZone(device.lastUsedAt) ?? '' })}`
          : t('health.scalePaired');
  const pillActive = Boolean(device?.paired && device.credentialActive && !deviceUnknown);

  return (
    <Stack gap="md" data-testid="health-panel">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={0}>
          <Title order={1}>{t('nav.summary')}</Title>
          <Text size="sm" c="dimmed">{t('health.subtitle')}</Text>
        </Stack>
        <Group gap="sm" align="center">
          <Badge
            radius="xl"
            data-testid="health-device-pill"
            style={
              pillActive
                ? { backgroundColor: 'var(--rz-chip-ok-bg)', color: 'var(--rz-chip-ok-fg)' }
                : { backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }
            }
          >
            {pillText}
          </Badge>
          <Button size="sm" variant="light" loading={loading} onClick={() => void refresh()} data-testid="health-refresh-btn">
            {t('health.refresh')}
          </Button>
        </Group>
      </Group>

      {error && (
        <Alert color="red" data-testid="health-error">
          <Stack gap="xs">
            <Text size="sm">{t('health.healthError', { error })}</Text>
            <Group>
              <Button size="compact-sm" variant="light" onClick={() => void refresh()} data-testid="health-retry-btn">
                {t('health.retry')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}

      <div ref={detailRef}>
        {selectedId && (
          <MeasurementDetail
            detail={detail}
            loading={detailLoading}
            error={detailError}
            onBack={() => setSelectedId(null)}
          />
        )}
      </div>

      {!hasMeasurements && !error && (
        <Card withBorder padding="md" data-testid="health-empty">
          <Stack gap="xs">
            <Text fw={600}>
              {deviceUnknown
                ? 'Device status unavailable'
                : device?.paired && !device.credentialActive
                  ? 'Re-pairing needed'
                  : device?.paired
                    ? 'Paired — no weigh-ins yet'
                    : 'No device paired yet'}
            </Text>
            <Text size="sm" c="dimmed">
              {deviceUnknown
                ? 'We could not check the paired-device status right now. Settings shows the authoritative status — retry or check there.'
                : device?.paired && !device.credentialActive
                  ? 'A scale is paired, but its credential is no longer active, so new measurements cannot arrive. Generate a new pairing token in Settings and pair the app again.'
                  : device?.paired
                    ? 'Your account is ready, but no measurements have arrived from the scale app yet. Step on the scale, then sync in the app — weigh-ins appear here after they reach the server.'
                    : 'Connect your scale to start tracking weight and body composition. Pairing happens in Settings; weigh-ins only appear here after the scale app uploads them.'}
            </Text>
            <Group>
              <Button size="sm" variant="light" onClick={() => onOpenSettings?.()} data-testid="health-empty-device-btn">
                Open Settings
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {hasMeasurements && !latestW && events.length > 0 && (
        <Card withBorder padding="md" data-testid="health-latest-nullutc">
          <Stack gap="sm">
            <Text fw={600}>Measurements without UTC timestamps</Text>
            <Text size="sm" c="dimmed">
              These weigh-ins were recorded with local times only, so Recuerdos cannot place them on a
              time-ordered trend or call them the latest by measurement time. Open the measurement
              below to see its values.
            </Text>
            <MeasurementRow ev={events[0]} onOpen={setSelectedId} />
          </Stack>
        </Card>
      )}

      {hasMeasurements && latestW && (
        <>
          <Card withBorder padding="md" data-testid="health-latest">
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start" wrap="wrap">
                <Stack gap={0}>
                  <Text size="xs" c="dimmed">
                    {nullUtcWeightCount > 0 ? 'Latest timestamped weight' : 'Latest weight'}
                  </Text>
                  <Text fw={700} size="xxl" data-testid="health-latest-weight">
                    {latestWeightExact ?? '—'}
                  </Text>
                </Stack>
                <Stack gap={2} align="flex-end">
                  <Text size="sm" fw={600} data-testid="health-latest-date">
                    {latestEvent
                      ? describeMeasurementTime(latestEvent).primary
                      : (formatInstantInViewerZone(latestW.point.measuredAtUtc) ?? '')}
                  </Text>
                  {latestEvent && describeMeasurementTime(latestEvent).recorded && (
                    <Text size="xs" c="dimmed">{describeMeasurementTime(latestEvent).recorded}</Text>
                  )}
                  {latestW && (
                    <Badge variant="light" size="sm" color="blue">
                      {valueClassLabel(weightSeries?.buckets[latestW.bucketIndex]?.bucket.valueClass ?? 'direct')}
                    </Badge>
                  )}
                </Stack>
              </Group>
              {diffText != null && prevW ? (
                <Text size="sm" c="dimmed" data-testid="health-weight-diff">
                  {diffText === '0'
                    ? 'Same as the previous weigh-in'
                    : `${diffText} kg`}{' '}
                  vs previous weigh-in on {formatDateInViewerZone(prevW.point.measuredAtUtc) ?? ''} — a simple
                  comparison of your last two recorded weights.
                </Text>
              ) : (
                <Text size="sm" c="dimmed" data-testid="health-weight-diff">
                  No earlier comparable weigh-in yet.
                </Text>
              )}
              {latestEvent && (
                <Group>
                  <Button size="compact-sm" variant="subtle" onClick={() => setSelectedId(latestEvent.eventId)} data-testid="health-latest-view-btn">
                    View this measurement
                  </Button>
                </Group>
              )}
              {nullUtcWeightCount > 0 && (
                <Text size="xs" c="dimmed" data-testid="health-latest-nullutc-note">
                  {nullUtcWeightCount} weigh-in(s) without a UTC timestamp are not counted here.
                </Text>
              )}
            </Stack>
          </Card>

          <Stack gap="sm" data-testid="health-composition">
            <Text fw={600}>Body composition</Text>
            {anyComposition && compFailedKinds.length > 0 && (
              <Text size="xs" c="orange" data-testid="health-composition-partial-failure">
                Some composition metrics could not be loaded ({compFailedKinds.map((k) => METRIC_REGISTRY[k].label).join(', ')}) — try Refresh.
              </Text>
            )}
            {!anyComposition ? (
              compFailedKinds.length > 0 ? (
                <Alert color="yellow" data-testid="health-composition-unavailable">
                  Body-composition data could not be loaded right now, so availability is unknown.
                  Weight data is unaffected — try Refresh.
                </Alert>
              ) : eventsHaveComposition ? (
                <Alert color="gray" data-testid="health-composition-empty">
                  Body composition was reported, but without UTC timestamps, so no timestamped latest
                  value or trend can be shown. Open the measurement below to see its values.
                </Alert>
              ) : (
                <Alert color="gray" data-testid="health-composition-empty">
                  These weigh-ins recorded weight only — no body-composition values were reported.
                  Composition appears here when the scale app reports it.
                </Alert>
              )
            ) : (
              <>
                {prominentCards.length > 0 && (
                  <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="sm">
                    {prominentCards.map(({ kind, def, latest }) => {
                      const text = formatMetricScaled(def, latest.point.valueScaled, latest.point.originalValue);
                      const active = trendKind === kind;
                      return (
                        <Card
                          key={kind}
                          withBorder
                          padding="sm"
                          data-testid={`health-composition-card-${kind}`}
                          style={active ? { borderColor: 'var(--rz-accent)' } : undefined}
                        >
                          <Stack gap={2}>
                            <Text size="xs" c="dimmed">{def.label}</Text>
                            <Text fw={700} size="lg">{text ?? '—'}</Text>
                            <Text size="xs" c="dimmed">
                              {formatDateInViewerZone(latest.point.measuredAtUtc) ?? ''}
                            </Text>
                            <AppLink
                              to="/health/trends"
                              onClick={() => setTrendKind(kind)}
                              style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}
                            >
                              {t('health.trendLink')}
                            </AppLink>
                          </Stack>
                        </Card>
                      );
                    })}
                  </SimpleGrid>
                )}
                {secondaryWithData.length > 0 && (
                  <Stack gap={4} data-testid="health-composition-secondary">
                    <Text size="sm" fw={600}>{t('health.moreMetrics')}</Text>
                    {secondaryWithData.map((kind) => {
                      const def = METRIC_REGISTRY[kind];
                      const latest = compSeries[kind] ? latestPoint(compSeries[kind]!.buckets) : null;
                      const text = latest ? formatMetricScaled(def, latest.point.valueScaled, latest.point.originalValue) : null;
                      return (
                        <Group
                          key={kind}
                          justify="space-between"
                          wrap="nowrap"
                          data-testid={`health-composition-secondary-${kind}`}
                        >
                          <Text size="sm">
                            {def.label} {text ?? ''}
                            {latest ? ` · ${formatDateInViewerZone(latest.point.measuredAtUtc) ?? ''}` : ''}
                          </Text>
                          <AppLink
                            to="/health/trends"
                            onClick={() => setTrendKind(kind)}
                            style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}
                          >
                            {t('health.trendLink')}
                          </AppLink>
                        </Group>
                      );
                    })}
                  </Stack>
                )}
              </>
            )}
          </Stack>

          {weightSeries && (
            <Card withBorder padding="md" data-testid="health-summary-chart">
              <Stack gap="sm">
                <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
                  <Text fw={600}>{t('health.weightTrend')}</Text>
                  <AppLink
                    to="/health/trends"
                    onClick={() => setTrendKind('weight')}
                    style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}
                  >
                    {t('health.openTrends')}
                  </AppLink>
                </Group>
                <TrendChart
                  def={METRIC_REGISTRY.weight}
                  buckets={weightSeries.buckets}
                  range="90d"
                  anchorMs={latestW?.atMs ?? null}
                  testIdPrefix="health-summary-weight-trend"
                />
              </Stack>
            </Card>
          )}
        </>
      )}
    </Stack>
  );
}

