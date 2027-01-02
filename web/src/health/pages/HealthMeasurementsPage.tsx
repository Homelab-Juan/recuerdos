import { useEffect, useState } from 'react';
import { Alert, Button, Loader } from '@mantine/core';
import { t } from '../../copy/en';
import { Sheet } from '../../shell/Sheet';
import { useHealthDataContext, useMeasurementDetail } from '../HealthDataProvider';
import { MeasurementDetail, MeasurementRow } from '../MeasurementDetail';

/**
 * Health Measurements page (redesign task 17): paginated history
 * list from the provider's event feed (Load more walks the API
 * cursor, appending without duplicates). "View this measurement"
 * opens the shared detail content in a Sheet (side on desktop,
 * bottom on mobile). Renders only API-returned fields (A9).
 */
export function HealthMeasurementsPage({
  onSessionExpired,
}: {
  onSessionExpired: (reason: string) => void;
}) {
  const {
    loading,
    ready,
    error,
    events,
    eventsNextCursor,
    loadMoreEvents,
    refresh,
  } = useHealthDataContext();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const { detail, detailLoading, detailError } = useMeasurementDetail(
    selectedId,
    onSessionExpired,
  );
  // Refresh on entry (provider persists across sections; see
  // HealthSummaryPage) so just-synced weigh-ins appear immediately.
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
          <h1 className="rz-page-title">{t('nav.measurements')}</h1>
          <p className="rz-page-sub">Every weigh-in recorded for your account, newest first.</p>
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

      {events.length === 0 ? (
        <div className="rz-empty" data-testid="health-measurements-empty">
          <span className="rz-empty-body">{t('health.noMeasurements')}</span>
        </div>
      ) : (
        <section className="rz-panel">
          <div className="rz-list">
            {events.map((ev) => (
              <MeasurementRow key={ev.eventId} ev={ev} onOpen={setSelectedId} />
            ))}
          </div>
        </section>
      )}

      {eventsNextCursor && (
        <div>
          <Button
            variant="light"
            data-testid="health-events-load-more"
            loading={loadingMore}
            onClick={() => {
              setLoadingMore(true);
              void loadMoreEvents().finally(() => setLoadingMore(false));
            }}
          >
            {t('health.loadMore')}
          </Button>
        </div>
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
    </div>
  );
}
