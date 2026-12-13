/**
 * M10.9 Health dashboard: latest weigh-in, merged metric trend
 * (weight + composition, selectable), body-composition latest
 * values, and measurement detail. Device pairing/arrival summary
 * lives in Settings (HealthDeviceSettings). Owner scoping is
 * entirely server-side (the session principal); this panel never
 * sends owner identifiers and renders only what the authorized
 * reads return. Data loading follows the existing panels' pattern
 * (authedFetch + effect state, 401 → session-expired flow); there
 * is no polling — Refresh reloads explicitly.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { ApiError } from '../auth/client';
import {
  fetchDeviceStatus,
  fetchMeasurementEventDetail,
  fetchMeasurementEvents,
  fetchMetricSeries,
  type DeviceStatus,
  type MeasurementEventDetail,
  type MeasurementEventSummary,
  type MetricSeries,
} from './api';
import {
  METRIC_REGISTRY,
  PROMINENT_COMPOSITION,
  formatDecimalText,
  formatMetricScaled,
  formatScaledDiff,
  metricDef,
  presenceLabel,
  valueClassLabel,
  type MetricDef,
  type MetricKind,
} from './metrics';
import {
  RANGE_OPTIONS,
  countPoints,
  latestPoint,
  previousInBucket,
  type RangeKey,
} from './series';
import { describeMeasurementTime, formatDateInViewerZone, formatInstantInViewerZone } from './time';
import { TrendChart } from './TrendChart';

const ALL_KINDS: MetricKind[] = [
  'weight', 'impedance', 'body_fat_percent', 'water_percent', 'muscle_percent',
  'protein_percent', 'bone_mass', 'lean_body_mass', 'basal_metabolic_rate',
  'visceral_fat_index', 'metabolic_age',
];

function is401(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401;
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong.';
}

function eventValue(ev: MeasurementEventSummary, kind: string) {
  return ev.values.find((v) => v.kind === kind) ?? null;
}

function reportedText(kind: string, value: string | null, scaled: number | null): string | null {
  const def = metricDef(kind);
  if (!def) return value ? formatDecimalText(value) : null;
  // Prefer the exact normalized scaled integer; fall back to the
  // delivered decimal text. Never render a raw scaled integer.
  return formatMetricScaled(def, scaled, value);
}

function eventWeightText(ev: MeasurementEventSummary): string | null {
  const v = eventValue(ev, 'weight');
  if (!v || v.presenceStatus !== 'reported') return null;
  return reportedText('weight', v.value, v.normalizedValueScaled);
}

function eventCompositionTexts(ev: MeasurementEventSummary): string[] {
  const out: string[] = [];
  for (const kind of PROMINENT_COMPOSITION) {
    const v = eventValue(ev, kind);
    if (v?.presenceStatus === 'reported') {
      const def = METRIC_REGISTRY[kind];
      const text = reportedText(kind, v.value, v.normalizedValueScaled);
      if (text) out.push(`${def.label} ${text}`);
    }
  }
  return out;
}

function completeness(ev: MeasurementEventSummary): { label: string; color: string } {
  const weight = eventValue(ev, 'weight');
  const hasWeight = weight?.presenceStatus === 'reported';
  const hasComp = ALL_KINDS.some(
    (k) => k !== 'weight' && k !== 'impedance' && eventValue(ev, k)?.presenceStatus === 'reported',
  );
  if (!hasWeight) return { label: 'Incomplete — weight not reported', color: 'orange' };
  return hasComp
    ? { label: 'Weight + composition', color: 'teal' }
    : { label: 'Weight only', color: 'gray' };
}

// ------------------------------------------------------------ provenance text

function calculationText(v: { valueClass: string; calculationLocation: string; calculatorId: string }): string {
  const parts = [valueClassLabel(v.valueClass)];
  if (v.calculationLocation === 'native_client') parts.push('calculated in the scale app');
  else if (v.calculationLocation === 'recuerdos_server') parts.push('calculated by Recuerdos');
  else if (v.calculationLocation === 'unknown_legacy') parts.push('calculation source unknown (legacy record)');
  if (v.calculatorId === 'okok_v2lib_ios_port' && v.calculationLocation === 'native_client') {
    // Already covered by the scale-app wording; no raw identifier shown.
  }
  return parts.join(' · ');
}

const FLAG_LABELS: Record<string, string> = {
  legacy_unknown_provenance: 'Legacy record — how calculated values were produced is unknown.',
  snapshot_missing: 'No profile snapshot was recorded with this measurement.',
  profile_app_default_fabricated:
    'The profile used for calculations was the scale app’s default, not a configured profile — treat calculated values with caution.',
  timestamp_disagreement: 'The recorded timestamps did not fully agree with each other.',
  future_at_ingest: 'The recorded measurement time was after the time Recuerdos received it.',
  epoch_suspect: 'The recorded time looks unusual and may be unreliable.',
  dst_gap: 'The recorded local time fell in a daylight-saving gap.',
  dst_ambiguous: 'The recorded local time was ambiguous (clocks went back).',
  offset_mismatch: 'The recorded timezone and offset did not fully agree.',
  offset_timezone_mismatch: 'The recorded offset did not match the recorded timezone.',
  extensions_reported_only: 'Extra device-reported data was attached to this measurement (not shown).',
};

// --------------------------------------------------------------------- rows

function MeasurementRow({
  ev,
  onOpen,
}: {
  ev: MeasurementEventSummary;
  onOpen: (eventId: string) => void;
}) {
  const time = describeMeasurementTime(ev);
  const comp = completeness(ev);
  const compTexts = eventCompositionTexts(ev);
  return (
    <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap" data-testid="health-event-row">
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Text fw={600} size="sm">
          {time.primary}
        </Text>
        {time.recorded && (
          <Text size="xs" c="dimmed">
            {time.recorded}
          </Text>
        )}
        <Text size="sm">
          <Text span fw={700}>
            {eventWeightText(ev) ?? 'Weight not reported'}
          </Text>
          {compTexts.length > 0 && (
            <Text span c="dimmed">
              {' · '}
              {compTexts.join(' · ')}
            </Text>
          )}
        </Text>
      </Stack>
      <Group gap="xs" align="center">
        <Badge color={comp.color} variant="light" size="sm">
          {comp.label}
        </Badge>
        <Button
          size="compact-sm"
          variant="subtle"
          aria-label={`View measurement from ${time.primary}`}
          onClick={() => onOpen(ev.eventId)}
        >
          View
        </Button>
      </Group>
    </Group>
  );
}

// ------------------------------------------------------------------- detail

function MeasurementDetail({
  detail,
  loading,
  error,
  onBack,
}: {
  detail: MeasurementEventDetail | null;
  loading: boolean;
  error: string | null;
  onBack: () => void;
}) {
  if (loading) {
    return (
      <Card withBorder padding="md" data-testid="health-detail-loading">
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">Loading measurement…</Text>
        </Group>
      </Card>
    );
  }
  if (error || !detail) {
    return (
      <Card withBorder padding="md" data-testid="health-detail">
        <Stack gap="sm">
          <Alert color="red" data-testid="health-detail-error">
            {error ?? 'This measurement is not available.'}
          </Alert>
          <Group>
            <Button size="sm" variant="light" onClick={onBack} data-testid="health-detail-back">
              ← Back
            </Button>
          </Group>
        </Stack>
      </Card>
    );
  }

  const time = describeMeasurementTime(detail);
  const weight = detail.values.find((v) => v.kind === 'weight');
  const weightText = weight?.presenceStatus === 'reported' ? reportedText('weight', weight.value, weight.normalizedValueScaled) : null;
  const reported = detail.values.filter((v) => v.presenceStatus === 'reported');
  const notReported = detail.values.filter((v) => v.presenceStatus !== 'reported');
  const snap = detail.snapshot;
  const flags = (detail.dataQualityFlags ?? []).map((f) => FLAG_LABELS[f]).filter(Boolean) as string[];
  const derivations = describeMeasurementTime(detail).note;

  return (
    <Card withBorder padding="md" data-testid="health-detail">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={2}>
            <Title order={4}>Measurement</Title>
            <Text size="sm" fw={600}>{time.primary}</Text>
            {time.recorded && <Text size="xs" c="dimmed">{time.recorded}</Text>}
            {derivations && <Text size="xs" c="dimmed">{derivations}</Text>}
          </Stack>
          <Button size="sm" variant="subtle" onClick={onBack} data-testid="health-detail-back">
            ← Back
          </Button>
        </Group>

        <Stack gap={0}>
          <Text size="xs" c="dimmed">Weight</Text>
          <Text fw={700} size="xl" data-testid="health-detail-weight">
            {weightText ?? 'Weight not reported'}
          </Text>
          {weight && weight.presenceStatus === 'reported' && (
            <Text size="xs" c="dimmed">{calculationText(weight)}</Text>
          )}
        </Stack>

        <Stack gap="xs">
          <Text fw={600} size="sm">All recorded values</Text>
          {reported.map((v) => {
            const def: MetricDef | null = metricDef(v.kind);
            const text = def
              ? formatMetricScaled(def, v.normalizedValueScaled, v.value)
              : formatDecimalText(v.value);
            return (
              <Group key={v.kind} justify="space-between" gap="sm" wrap="wrap">
                <Stack gap={0}>
                  <Text size="sm">{def?.label ?? 'Other measurement'}</Text>
                  <Text size="xs" c="dimmed">{calculationText(v)}</Text>
                </Stack>
                <Text size="sm" fw={600}>{text ?? '—'}</Text>
              </Group>
            );
          })}
          {notReported.length > 0 && (
            <Stack gap={2}>
              <Text size="sm" fw={600} mt="xs">Not in this measurement</Text>
              {notReported.map((v) => {
                const def = metricDef(v.kind);
                return (
                  <Text key={v.kind} size="sm" c="dimmed">
                    {def?.label ?? 'Other measurement'}: {presenceLabel(v.presenceStatus)}
                  </Text>
                );
              })}
            </Stack>
          )}
        </Stack>

        <Stack gap="xs">
          <Text fw={600} size="sm">Where it came from</Text>
          <Text size="sm">
            Recorded by the paired scale app{detail.deviceClassReported ? ` (${detail.deviceClassReported})` : ''}.
          </Text>
          <Text size="sm" c="dimmed" data-testid="health-detail-ingested">
            Received by Recuerdos {formatInstantInViewerZone(detail.ingestedAt) ?? ''}.
          </Text>
          {snap.disposition === 'missing' ? (
            <Text size="sm">No profile snapshot was recorded for this measurement.</Text>
          ) : (
            <Stack gap={2}>
              <Text size="sm" fw={500}>Profile used at capture (snapshot, not current settings)</Text>
              {snap.ageYears != null && <Text size="sm">Age: {snap.ageYears}</Text>}
              {snap.sexCategory && (
                <Text size="sm">
                  Sex category: {snap.sexCategory === 'male' ? 'Male' : snap.sexCategory === 'female' ? 'Female' : snap.sexCategory}
                </Text>
              )}
              {snap.heightValue && (
                <Text size="sm">
                  Height: {formatDecimalText(snap.heightValue) ?? snap.heightValue}
                  {snap.heightUnit ? ` ${snap.heightUnit}` : ''}
                </Text>
              )}
              {snap.profileConfigStatus === 'user_configured' && (
                <Text size="sm">Profile was configured by the user in the scale app.</Text>
              )}
              {snap.profileConfigStatus === 'app_default_fabricated' && (
                <Text size="sm" c="orange">
                  The app used its default profile for calculations — treat calculated values with caution.
                </Text>
              )}
            </Stack>
          )}
          {flags.map((f) => (
            <Text key={f} size="sm" c="dimmed">{f}</Text>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}

// --------------------------------------------------------------------- panel

export function HealthPanel({
  onSessionExpired,
  onOpenSettings,
}: {
  onSessionExpired: (reason: string) => void;
  onOpenSettings?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  // True after the first load settles: later Refreshes keep the panel
  // (and the embedded device-settings pairing token) mounted.
  const [ready, setReady] = useState(false);
  const [compFailedKinds, setCompFailedKinds] = useState<MetricKind[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [deviceUnknown, setDeviceUnknown] = useState(false);
  const [events, setEvents] = useState<MeasurementEventSummary[]>([]);
  const [weightSeries, setWeightSeries] = useState<MetricSeries | null>(null);
  const [compSeries, setCompSeries] = useState<Partial<Record<MetricKind, MetricSeries>>>({});
  const [trendKind, setTrendKind] = useState<MetricKind>('weight');
  const [trendRange, setTrendRange] = useState<RangeKey>('90d');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MeasurementEventDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const [devRes, weightRes, eventsRes] = await Promise.allSettled([
          fetchDeviceStatus(signal),
          fetchMetricSeries('weight', 200, signal),
          fetchMeasurementEvents({ limit: 20 }, signal),
        ]);
        for (const r of [devRes, weightRes, eventsRes]) {
          if (r.status === 'rejected' && is401(r.reason)) {
            onSessionExpired('Your session has expired or was revoked. Please log in again.');
            return;
          }
        }
        if (devRes.status === 'fulfilled') {
          setDevice(devRes.value);
          setDeviceUnknown(false);
        } else if (!signal?.aborted) {
          // Device summary is supplementary, but never claim "not paired"
          // when the status fetch itself failed.
          setDevice(null);
          setDeviceUnknown(true);
        }
        if (weightRes.status === 'fulfilled') setWeightSeries(weightRes.value);
        if (eventsRes.status === 'fulfilled') {
          setEvents(eventsRes.value.events);
        }
        const hardFailure = weightRes.status === 'rejected' || eventsRes.status === 'rejected';
        if (hardFailure && !signal?.aborted) {
          const reason = weightRes.status === 'rejected' ? weightRes.reason : eventsRes.status === 'rejected' ? eventsRes.reason : null;
          setError(reason ? errMessage(reason) : 'Health data could not be loaded.');
        }
        // Composition series are supplementary: a failure for one kind
        // degrades that metric only, never the weight dashboard.
        const kinds = ALL_KINDS.filter((k) => k !== 'weight');
        const results = await Promise.allSettled(kinds.map((k) => fetchMetricSeries(k, 200, signal)));
        const expired = results.find((r) => r.status === 'rejected' && is401(r.reason));
        if (expired) {
          onSessionExpired('Your session has expired or was revoked. Please log in again.');
          return;
        }
        // Replace (never merge) so a kind that fails on Refresh cannot
        // silently keep presenting stale series as current.
        const nextSeries: Partial<Record<MetricKind, MetricSeries>> = {};
        const failed: MetricKind[] = [];
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') nextSeries[kinds[i]] = r.value;
          else failed.push(kinds[i]);
        });
        setCompSeries(nextSeries);
        setCompFailedKinds(failed);
      } catch (e) {
        if (!signal?.aborted) setError(errMessage(e));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setReady(true);
        }
      }
    },
    [onSessionExpired],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Detail fetch (on selection only; never N+1 for lists).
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

  const latestW = useMemo(
    () => (weightSeries ? latestPoint(weightSeries.buckets) : null),
    [weightSeries],
  );
  const prevW = useMemo(
    () => (weightSeries && latestW ? previousInBucket(weightSeries.buckets, latestW) : null),
    [weightSeries, latestW],
  );
  const latestEvent = useMemo(
    () => (latestW ? events.find((e) => e.eventId === latestW.point.eventId) ?? null : null),
    [events, latestW],
  );
  const hasMeasurements = events.length > 0 || countPoints(weightSeries) > 0;
  // Series exclude NULL-UTC points by contract; surface that wherever
  // a "latest" or trend claim is made from series data.
  const nullUtcWeightCount = weightSeries?.excludedNullUtcPoints ?? 0;
  const eventsHaveComposition = useMemo(
    () =>
      events.some((ev) =>
        ALL_KINDS.some(
          (k) => k !== 'weight' && k !== 'impedance' && eventValue(ev, k)?.presenceStatus === 'reported',
        ),
      ),
    [events],
  );

  const prominentCards = useMemo(
    () =>
      PROMINENT_COMPOSITION.flatMap((kind) => {
        const series = compSeries[kind];
        const latest = series ? latestPoint(series.buckets) : null;
        return latest ? [{ kind, def: METRIC_REGISTRY[kind], series: series!, latest }] : [];
      }),
    [compSeries],
  );
  const secondaryWithData = useMemo(
    () =>
      ALL_KINDS.filter(
        (k) => k !== 'weight' && !PROMINENT_COMPOSITION.includes(k) && countPoints(compSeries[k]) > 0,
      ),
    [compSeries],
  );
  const anyComposition = prominentCards.length > 0 || secondaryWithData.length > 0;
  const compKindsWithData = useMemo(
    () => ALL_KINDS.filter((k) => k !== 'weight' && countPoints(compSeries[k]) > 0),
    [compSeries],
  );
  // Merged trend: weight is always selectable; a composition kind is
  // selectable while it has timestamped data, else fall back to weight.
  const effectiveTrendKind: MetricKind =
    trendKind === 'weight' || compKindsWithData.includes(trendKind) ? trendKind : 'weight';
  const trendSeries = effectiveTrendKind === 'weight' ? weightSeries : (compSeries[effectiveTrendKind] ?? null);
  const trendDef = METRIC_REGISTRY[effectiveTrendKind];
  const trendAnchorMs = trendSeries ? (latestPoint(trendSeries.buckets)?.atMs ?? null) : null;

  const weightDef = METRIC_REGISTRY.weight;
  const latestWeightExact = latestW
    ? formatMetricScaled(weightDef, latestW.point.valueScaled, latestW.point.originalValue)
    : null;
  const diffText =
    latestW && prevW && latestW.bucketIndex === prevW.bucketIndex
      ? formatScaledDiff(latestW.point.valueScaled, prevW.point.valueScaled, weightDef.scale)
      : null;

  if (loading && !ready) {
    return (
      <Card withBorder padding="md" data-testid="health-panel">
        <Group gap="sm" data-testid="health-loading">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">Loading your health data…</Text>
        </Group>
      </Card>
    );
  }

  return (
    <Stack gap="md" data-testid="health-panel">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={0}>
          <Title order={3}>Health</Title>
          <Text size="sm" c="dimmed">Weight and body composition from your paired scale app.</Text>
        </Stack>
        <Button size="sm" variant="light" loading={loading} onClick={() => void load()} data-testid="health-refresh-btn">
          Refresh
        </Button>
      </Group>

      {error && (
        <Alert color="red" data-testid="health-error">
          <Stack gap="xs">
            <Text size="sm">Health data could not be loaded: {error}</Text>
            <Group>
              <Button size="compact-sm" variant="light" onClick={() => void load()} data-testid="health-retry-btn">
                Retry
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
                      const active = effectiveTrendKind === kind;
                      return (
                        <Card
                          key={kind}
                          withBorder
                          padding="sm"
                          data-testid={`health-composition-card-${kind}`}
                          style={active ? { borderColor: 'var(--mantine-color-blue-5)' } : undefined}
                        >
                          <Stack gap={2}>
                            <Text size="xs" c="dimmed">{def.label}</Text>
                            <Text fw={700} size="lg">{text ?? '—'}</Text>
                            <Text size="xs" c="dimmed">
                              {formatDateInViewerZone(latest.point.measuredAtUtc) ?? ''}
                            </Text>
                            <Button
                              size="compact-xs"
                              variant={active ? 'light' : 'subtle'}
                              aria-label={`Show ${def.label} trend`}
                              aria-pressed={active}
                              onClick={() => setTrendKind(kind)}
                            >
                              {active ? 'Showing trend' : 'Show trend'}
                            </Button>
                          </Stack>
                        </Card>
                      );
                    })}
                  </SimpleGrid>
                )}
                {secondaryWithData.length > 0 && (
                  <Group gap="xs" data-testid="health-composition-secondary">
                    {secondaryWithData.map((kind) => {
                      const def = METRIC_REGISTRY[kind];
                      const latest = compSeries[kind] ? latestPoint(compSeries[kind]!.buckets) : null;
                      const text = latest ? formatMetricScaled(def, latest.point.valueScaled, latest.point.originalValue) : null;
                      return (
                        <Button
                          key={kind}
                          size="compact-xs"
                          variant={effectiveTrendKind === kind ? 'filled' : 'light'}
                          color={effectiveTrendKind === kind ? 'blue' : 'gray'}
                          data-testid={`health-composition-secondary-${kind}`}
                          aria-pressed={effectiveTrendKind === kind}
                          onClick={() => setTrendKind(kind)}
                        >
                          {def.label} {text ?? ''} · {latest ? (formatDateInViewerZone(latest.point.measuredAtUtc) ?? '') : ''}
                        </Button>
                      );
                    })}
                  </Group>
                )}
              </>
            )}
          </Stack>

          <Card withBorder padding="md" data-testid="health-trend-card">
            <Stack gap="sm">
              <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
                <Stack gap="xs">
                  <Text fw={600}>Trend</Text>
                  <Select
                    aria-label="Trend metric"
                    data-testid="health-trend-select"
                    value={effectiveTrendKind}
                    onChange={(v) => v && setTrendKind(v as MetricKind)}
                    data={[
                      { value: 'weight', label: 'Weight' },
                      ...compKindsWithData.map((k) => ({
                        value: k,
                        label: METRIC_REGISTRY[k].label,
                      })),
                    ]}
                    comboboxProps={{ withinPortal: false }}
                  />
                </Stack>
                <SegmentedControl
                  aria-label="Trend period"
                  data-testid="health-trend-range"
                  value={trendRange}
                  onChange={(v) => setTrendRange(v as RangeKey)}
                  data={RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  size="xs"
                />
              </Group>
              <Text size="xs" c="dimmed">
                Recorded measurements only. Dates shown in your browser’s timezone; the line breaks across gaps over 90 days.
              </Text>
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
              {trendSeries && countPoints(trendSeries) < 2 && (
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
        </>
      )}

    </Stack>
  );
}
