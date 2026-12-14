/**
 * Measurement row + detail rendering (extracted from HealthPanel
 * in redesign task 18 so Summary/Measurements pages share them
 * without the legacy panel). Renders only API-returned fields
 * with their provenance/time context (A9).
 */
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { ApiError } from '../auth/client';
import { deleteMeasurementEvent, type MeasurementEventDetail, type MeasurementEventSummary } from './api';
import { ALL_KINDS, eventValue } from './HealthDataProvider';
import {
  METRIC_REGISTRY,
  PROMINENT_COMPOSITION,
  formatDecimalText,
  formatMetricScaled,
  metricDef,
  presenceLabel,
  valueClassLabel,
  type MetricDef,
} from './metrics';
import { describeMeasurementTime, formatInstantInViewerZone } from './time';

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

export function MeasurementRow({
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

export function MeasurementDetail({
  detail,
  loading,
  error,
  onBack,
  onDeleted,
  onSessionExpired,
}: {
  detail: MeasurementEventDetail | null;
  loading: boolean;
  error: string | null;
  onBack: () => void;
  onDeleted?: () => void;
  onSessionExpired?: (reason: string) => void;
}) {
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const doDelete = async () => {
    if (!detail) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMeasurementEvent(detail.eventId);
      onDeleted?.();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        onSessionExpired?.('Your session has expired or was revoked. Please log in again.');
      } else if (e instanceof ApiError && e.status === 404) {
        onDeleted?.(); // already gone — same end state
      } else {
        setDeleteError(e instanceof Error ? e.message : 'Delete failed.');
      }
    } finally {
      setDeleting(false);
    }
  };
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
            {detail.originSystem === 'okok_cloud'
              ? 'Synced from your OKOK cloud account.'
              : `Recorded by the paired scale app${detail.deviceClassReported ? ` (${detail.deviceClassReported})` : ''}.`}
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

        {onDeleted && (
          <Stack gap="xs">
            {deleteError && (
              <Alert color="red" data-testid="health-detail-delete-error">
                {deleteError}
              </Alert>
            )}
            {!deleteArmed ? (
              <Group>
                <Button
                  size="sm"
                  variant="light"
                  color="red"
                  data-testid="health-detail-delete-btn"
                  onClick={() => setDeleteArmed(true)}
                >
                  Delete measurement
                </Button>
              </Group>
            ) : (
              <>
                <Text size="sm" c="dimmed">
                  This removes the measurement from your history and trends. It cannot be undone here.
                </Text>
                <Group>
                  <Button
                    size="sm"
                    color="red"
                    loading={deleting}
                    data-testid="health-detail-delete-confirm-btn"
                    onClick={() => void doDelete()}
                  >
                    Confirm delete
                  </Button>
                  <Button size="sm" variant="subtle" onClick={() => setDeleteArmed(false)}>
                    Keep measurement
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

