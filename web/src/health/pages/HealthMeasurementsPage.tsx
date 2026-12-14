import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from '@mantine/core';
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
      <Title order={1}>{t('nav.measurements')}</Title>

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

      {events.length === 0 ? (
        <Text size="sm" c="dimmed" data-testid="health-measurements-empty">
          {t('health.noMeasurements')}
        </Text>
      ) : (
        <Stack gap="xs">
          {events.map((ev) => (
            <MeasurementRow key={ev.eventId} ev={ev} onOpen={setSelectedId} />
          ))}
        </Stack>
      )}

      {eventsNextCursor && (
        <Group>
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
        </Group>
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
    </Stack>
  );
}
