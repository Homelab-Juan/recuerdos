import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Loader } from '@mantine/core';
import { t } from '../../copy/en';
import { AppLink } from '../../shell/router';
import { Sheet } from '../../shell/Sheet';

import { useHealthDataContext, useMeasurementDetail } from '../HealthDataProvider';
import { MeasurementDetail, MeasurementRow } from '../MeasurementDetail';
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
  const { detail, detailLoading, detailError } = useMeasurementDetail(
    selectedId,
    onSessionExpired,
  );
  // Refresh on entry: the provider persists across health sections,
  // so data synced/uploaded elsewhere (e.g. OkOK sync in Settings)
  // must not stay stale until a full page reload.
  useEffect(() => {
    void refresh();
  }, [refresh]);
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
          <h1 className="rz-page-title">{t('nav.summary')}</h1>
          <p className="rz-page-sub">Weight and body composition from your paired scale.</p>
        </div>
      </div>

      {error && (
        <Alert color="red" data-testid="health-error">
          <div className="rz-stack" style={{ gap: 10 }}>
            <span>{t('health.healthError', { error })}</span>
            <div>
              <Button size="compact-sm" variant="light" onClick={() => void refresh()} data-testid="health-retry-btn">
                {t('health.retry')}
              </Button>
            </div>
          </div>
        </Alert>
      )}

      <Sheet
        opened={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('health.measurementDetail')}
        testId="measurement-detail-sheet"
      >
        <MeasurementDetail
          detail={detail}
          loading={detailLoading}
          error={detailError}
          onBack={() => setSelectedId(null)}
          onDeleted={() => {
            setSelectedId(null);
            void refresh();
          }}
          onSessionExpired={onSessionExpired}
        />
      </Sheet>

      {!hasMeasurements && !error && (
        <section className="rz-panel" data-testid="health-empty">
          <div className="rz-empty" style={{ border: 'none', background: 'none', padding: '12px 0' }}>
            <span className="rz-empty-title">
              {deviceUnknown
                ? 'Device status unavailable'
                : device?.paired && !device.credentialActive
                  ? 'Re-pairing needed'
                  : device?.paired
                    ? 'Paired — no weigh-ins yet'
                    : 'No device paired yet'}
            </span>
            <span className="rz-empty-body">
              {deviceUnknown
                ? 'We could not check the paired-device status right now. Settings shows the authoritative status. Retry or check there.'
                : device?.paired && !device.credentialActive
                  ? 'A scale is paired, but its credential is no longer active, so new measurements cannot arrive. Generate a new pairing token in Settings and pair the app again.'
                  : device?.paired
                    ? 'Your account is ready, but no measurements have arrived from the scale app yet. Step on the scale, then sync in the app. Weigh-ins appear here after they reach the server.'
                    : 'Connect your scale to start tracking weight and body composition. Pairing happens in Settings; weigh-ins only appear here after the scale app uploads them.'}
            </span>
            <Button size="sm" variant="light" onClick={() => onOpenSettings?.()} data-testid="health-empty-device-btn">
              Open Settings
            </Button>
          </div>
        </section>
      )}

      {hasMeasurements && !latestW && events.length > 0 && (
        <section className="rz-panel" data-testid="health-latest-nullutc">
          <h2 className="rz-section-title" style={{ marginBottom: 8 }}>
            Measurements without UTC timestamps
          </h2>
          <p className="rz-panel-sub" style={{ marginBottom: 10 }}>
            These weigh-ins were recorded with local times only, so Recuerdos cannot place them on a
            time-ordered trend or call them the latest by measurement time. Open the measurement
            below to see its values.
          </p>
          <div className="rz-list">
            <MeasurementRow ev={events[0]} onOpen={setSelectedId} />
          </div>
        </section>
      )}

      {hasMeasurements && latestW && (
        <>
          <div className="rz-split">
            <div className="rz-stack">
              <section className="rz-hero" data-testid="health-latest" aria-labelledby="health-latest-label">
                <span className="rz-hero-label" id="health-latest-label">
                  {nullUtcWeightCount > 0 ? 'Latest timestamped weight' : 'Latest weight'}
                </span>
                <span className="rz-hero-value" data-testid="health-latest-weight">
                  {latestWeightExact ?? 'Not recorded'}
                </span>
                <div className="rz-hero-meta">
                  <span data-testid="health-latest-date">
                    {latestEvent
                      ? describeMeasurementTime(latestEvent).primary
                      : (formatInstantInViewerZone(latestW.point.measuredAtUtc) ?? '')}
                  </span>
                  {latestEvent && describeMeasurementTime(latestEvent).recorded && (
                    <span>{describeMeasurementTime(latestEvent).recorded}</span>
                  )}
                  <Badge variant="light" size="sm" color="blue">
                    {valueClassLabel(weightSeries?.buckets[latestW.bucketIndex]?.bucket.valueClass ?? 'direct')}
                  </Badge>
                </div>
                {diffText != null && prevW ? (
                  <p className="rz-panel-sub" data-testid="health-weight-diff" style={{ marginTop: 8 }}>
                    <strong style={{ color: 'var(--rz-text)' }}>
                      {diffText === '0' ? 'Same as the previous weigh-in' : `${diffText} kg`}
                    </strong>{' '}
                    vs previous weigh-in on {formatDateInViewerZone(prevW.point.measuredAtUtc) ?? ''}.
                    {' '}A simple comparison of your last two recorded weights.
                  </p>
                ) : (
                  <p className="rz-panel-sub" data-testid="health-weight-diff" style={{ marginTop: 8 }}>
                    No earlier comparable weigh-in yet.
                  </p>
                )}
                {latestEvent && (
                  <div style={{ marginTop: 8 }}>
                    <Button
                      size="compact-sm"
                      variant="subtle"
                      onClick={() => setSelectedId(latestEvent.eventId)}
                      data-testid="health-latest-view-btn"
                    >
                      View this measurement
                    </Button>
                  </div>
                )}
                {nullUtcWeightCount > 0 && (
                  <p className="rz-footnote" data-testid="health-latest-nullutc-note" style={{ marginTop: 4 }}>
                    {nullUtcWeightCount} weigh-in(s) without a UTC timestamp are not counted here.
                  </p>
                )}
              </section>

              {weightSeries && (
                <section className="rz-panel" data-testid="health-summary-chart">
                  <div className="rz-panel-head">
                    <h2 className="rz-section-title">{t('health.weightTrend')}</h2>
                    <AppLink
                      to="/health/trends"
                      onClick={() => setTrendKind('weight')}
                      className="rz-link"
                    >
                      {t('health.openTrends')}
                    </AppLink>
                  </div>
                  <TrendChart
                    def={METRIC_REGISTRY.weight}
                    buckets={weightSeries.buckets}
                    range="90d"
                    anchorMs={latestW?.atMs ?? null}
                    testIdPrefix="health-summary-weight-trend"
                  />
                </section>
              )}
            </div>

            <div className="rz-stack">
              <section data-testid="health-composition" className="rz-stack" aria-labelledby="health-composition-title">
                <div className="rz-panel-head" style={{ marginBottom: 0 }}>
                  <h2 className="rz-section-title" id="health-composition-title">
                    Body composition
                  </h2>
                </div>
                {anyComposition && compFailedKinds.length > 0 && (
                  <p className="rz-warn-line" data-testid="health-composition-partial-failure">
                    Some composition metrics could not be loaded ({compFailedKinds.map((k) => METRIC_REGISTRY[k].label).join(', ')}). Try Refresh.
                  </p>
                )}
                {!anyComposition ? (
                  compFailedKinds.length > 0 ? (
                    <Alert color="yellow" data-testid="health-composition-unavailable">
                      Body-composition data could not be loaded right now, so availability is unknown.
                      Weight data is unaffected. Try Refresh.
                    </Alert>
                  ) : eventsHaveComposition ? (
                    <Alert color="gray" data-testid="health-composition-empty">
                      Body composition was reported, but without UTC timestamps, so no timestamped latest
                      value or trend can be shown. Open the measurement below to see its values.
                    </Alert>
                  ) : (
                    <Alert color="gray" data-testid="health-composition-empty">
                      These weigh-ins recorded weight only. No body-composition values were reported.
                      Composition appears here when the scale app reports it.
                    </Alert>
                  )
                ) : (
                  <>
                    {prominentCards.length > 0 && (
                      <div className="rz-comp-grid">
                        {prominentCards.map(({ kind, def, latest }) => {
                          const text = formatMetricScaled(def, latest.point.valueScaled, latest.point.originalValue);
                          const active = trendKind === kind;
                          return (
                            <div
                              key={kind}
                              className="rz-comp-card"
                              data-active={active ? 'true' : undefined}
                              data-testid={`health-composition-card-${kind}`}
                            >
                              <span className="rz-stat-label">{def.label}</span>
                              <span className="rz-stat-value">{text ?? 'Not recorded'}</span>
                              <span className="rz-stat-sub">
                                {formatDateInViewerZone(latest.point.measuredAtUtc) ?? ''}
                              </span>
                              <AppLink
                                to="/health/trends"
                                onClick={() => setTrendKind(kind)}
                                className="rz-link"
                              >
                                {t('health.trendLink')}
                              </AppLink>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </section>

              {secondaryWithData.length > 0 && (
                <div className="rz-comp-grid" data-testid="health-composition-secondary">
                  {secondaryWithData.map((kind) => {
                    const def = METRIC_REGISTRY[kind];
                    const latest = compSeries[kind] ? latestPoint(compSeries[kind]!.buckets) : null;
                    const text = latest ? formatMetricScaled(def, latest.point.valueScaled, latest.point.originalValue) : null;
                    const active = trendKind === kind;
                    return (
                      <div
                        key={kind}
                        className="rz-comp-card"
                        data-active={active ? 'true' : undefined}
                        data-testid={`health-composition-card-${kind}`}
                      >
                        <span className="rz-stat-label">{def.label}</span>
                        <span className="rz-stat-value">{text ?? 'Not recorded'}</span>
                        <span className="rz-stat-sub">
                          {latest ? formatDateInViewerZone(latest.point.measuredAtUtc) ?? '' : ''}
                        </span>
                        <AppLink
                          to="/health/trends"
                          onClick={() => setTrendKind(kind)}
                          className="rz-link"
                        >
                          {t('health.trendLink')}
                        </AppLink>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
