/**
 * Measurement row + detail rendering (extracted from HealthPanel
 * in redesign task 18 so Summary/Measurements pages share them
 * without the legacy panel). Renders only API-returned fields
 * with their provenance/time context (A9).
 */
import { useState } from 'react';
import { Alert, Badge, Button, Loader } from '@mantine/core';
import { ArrowLeft } from '@phosphor-icons/react';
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
  if (!hasWeight) return { label: 'Incomplete: weight not reported', color: 'orange' };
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
  legacy_unknown_provenance: 'Legacy record: how calculated values were produced is unknown.',
  snapshot_missing: 'No profile snapshot was recorded with this measurement.',
  profile_app_default_fabricated:
    'The profile used for calculations was the scale app’s default, not a configured profile. Treat calculated values with caution.',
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
    <div className="rz-row rz-measure-row" data-testid="health-event-row">
      <div className="rz-row-main">
        <span className="rz-row-title" style={{ whiteSpace: 'normal' }}>
          {time.primary}
        </span>
        {time.recorded && (
          <span className="rz-row-meta" style={{ whiteSpace: 'normal' }}>
            {time.recorded}
          </span>
        )}
        <span className="rz-row-meta" style={{ whiteSpace: 'normal' }}>
          <strong style={{ color: 'var(--rz-text)', fontWeight: 600 }}>
            {eventWeightText(ev) ?? 'Weight not reported'}
          </strong>
          {compTexts.length > 0 ? ` · ${compTexts.join(' · ')}` : ''}
        </span>
      </div>
      <div className="rz-measure-side">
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
      </div>
    </div>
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
      <div className="rz-loading" data-testid="health-detail-loading">
        <Loader size="sm" />
        <span>Loading measurement…</span>
      </div>
    );
  }
  if (error || !detail) {
    return (
      <div className="rz-stack" data-testid="health-detail">
        <Alert color="red" data-testid="health-detail-error">
          {error ?? 'This measurement is not available.'}
        </Alert>
        <div>
          <Button
            size="sm"
            variant="light"
            leftSection={<ArrowLeft size={15} aria-hidden />}
            onClick={onBack}
            data-testid="health-detail-back"
          >
            Back
          </Button>
        </div>
      </div>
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
    <div className="rz-stack" data-testid="health-detail">
      <div className="rz-detail-head">
        <div>
          <h2 className="rz-section-title">Measurement</h2>
          <p className="rz-panel-sub" style={{ fontWeight: 600, color: 'var(--rz-text)' }}>{time.primary}</p>
          {time.recorded && <p className="rz-footnote">{time.recorded}</p>}
          {derivations && <p className="rz-footnote">{derivations}</p>}
        </div>
        <Button
          size="sm"
          variant="subtle"
          leftSection={<ArrowLeft size={15} aria-hidden />}
          onClick={onBack}
          data-testid="health-detail-back"
        >
          Back
        </Button>
      </div>

      <div className="rz-detail-weight">
        <span className="rz-stat-label">Weight</span>
        <span className="rz-hero-value rz-detail-weight-value" data-testid="health-detail-weight">
          {weightText ?? 'Weight not reported'}
        </span>
        {weight && weight.presenceStatus === 'reported' && (
          <span className="rz-footnote">{calculationText(weight)}</span>
        )}
      </div>

      <section className="rz-detail-section">
        <h3 className="rz-section-title">All recorded values</h3>
        <div className="rz-list">
          {reported.map((v) => {
            const def: MetricDef | null = metricDef(v.kind);
            const text = def
              ? formatMetricScaled(def, v.normalizedValueScaled, v.value)
              : formatDecimalText(v.value);
            return (
              <div key={v.kind} className="rz-row">
                <div className="rz-row-main">
                  <span className="rz-row-title" style={{ whiteSpace: 'normal' }}>
                    {def?.label ?? 'Other measurement'}
                  </span>
                  <span className="rz-row-meta" style={{ whiteSpace: 'normal' }}>
                    {calculationText(v)}
                  </span>
                </div>
                <span className="rz-row-amount">{text ?? 'Not recorded'}</span>
              </div>
            );
          })}
        </div>
        {notReported.length > 0 && (
          <div className="rz-stack" style={{ gap: 4 }}>
            <h4 className="rz-section-title" style={{ fontSize: '0.92rem' }}>
              Not in this measurement
            </h4>
            {notReported.map((v) => {
              const def = metricDef(v.kind);
              return (
                <p key={v.kind} className="rz-footnote" style={{ margin: 0 }}>
                  {def?.label ?? 'Other measurement'}: {presenceLabel(v.presenceStatus)}
                </p>
              );
            })}
          </div>
        )}
      </section>

      <section className="rz-detail-section">
        <h3 className="rz-section-title">Where it came from</h3>
        <p className="rz-panel-sub">
          {detail.originSystem === 'okok_cloud'
            ? 'Synced from your OKOK cloud account.'
            : `Recorded by the paired scale app${detail.deviceClassReported ? ` (${detail.deviceClassReported})` : ''}.`}
        </p>
        <p className="rz-footnote" data-testid="health-detail-ingested" style={{ margin: 0 }}>
          Received by Recuerdos {formatInstantInViewerZone(detail.ingestedAt) ?? ''}.
        </p>
        {snap.disposition === 'missing' ? (
          <p className="rz-panel-sub">No profile snapshot was recorded for this measurement.</p>
        ) : (
          <div className="rz-list">
            <p className="rz-footnote" style={{ margin: 0 }}>
              Profile used at capture (snapshot, not current settings)
            </p>
            {snap.ageYears != null && <p className="rz-footnote" style={{ margin: 0 }}>Age: {snap.ageYears}</p>}
            {snap.sexCategory && (
              <p className="rz-footnote" style={{ margin: 0 }}>
                Sex category: {snap.sexCategory === 'male' ? 'Male' : snap.sexCategory === 'female' ? 'Female' : snap.sexCategory}
              </p>
            )}
            {snap.heightValue && (
              <p className="rz-footnote" style={{ margin: 0 }}>
                Height: {formatDecimalText(snap.heightValue) ?? snap.heightValue}
                {snap.heightUnit ? ` ${snap.heightUnit}` : ''}
              </p>
            )}
            {snap.profileConfigStatus === 'user_configured' && (
              <p className="rz-footnote" style={{ margin: 0 }}>
                Profile was configured by the user in the scale app.
              </p>
            )}
            {snap.profileConfigStatus === 'app_default_fabricated' && (
              <p className="rz-footnote" style={{ margin: 0, color: 'var(--rz-warn-fg)' }}>
                The app used its default profile for calculations. Treat calculated values with caution.
              </p>
            )}
          </div>
        )}
        {flags.map((f) => (
          <p key={f} className="rz-footnote" style={{ margin: 0 }}>{f}</p>
        ))}
      </section>

      {onDeleted && (
        <section className="rz-detail-section">
          {deleteError && (
            <Alert color="red" data-testid="health-detail-delete-error">
              {deleteError}
            </Alert>
          )}
          {!deleteArmed ? (
            <div>
              <Button
                size="sm"
                variant="light"
                color="red"
                data-testid="health-detail-delete-btn"
                onClick={() => setDeleteArmed(true)}
              >
                Delete measurement
              </Button>
            </div>
          ) : (
            <>
              <p className="rz-panel-sub">
                This removes the measurement from your history and trends. It cannot be undone here.
              </p>
              <div className="rz-actions">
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
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
