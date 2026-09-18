import { t } from '@/i18n';
import type { HealthTracker, TrackerType } from '@/lib/types/health';
import { Body, Card, Caption, TitleM } from '@/shared/ui/components';
import { View } from 'react-native';

export const TRACKER_LABEL_KEYS: Record<TrackerType, string> = {
  weight: 'health.trends_tracker_weight',
  steps: 'health.trends_tracker_steps',
  calories: 'health.trends_tracker_calories',
  medication: 'health.trends_tracker_medication',
  measurement: 'health.trends_tracker_measurements',
};

type HealthTrackerListProps = {
  trackers: HealthTracker[];
  hintFor: (tracker: HealthTracker) => string;
};

/**
 * Health home desktop rendition (plan §2.4): the enabled-trackers sidebar.
 * Presentational — data + today's value hints come from `useHealthHome`.
 */
export function HealthTrackerList({ trackers, hintFor }: HealthTrackerListProps) {
  return (
    <Card density="compact">
      <View style={{ padding: 14, gap: 12 }}>
        <TitleM>{t('health.home_trackers_title')}</TitleM>
        <View style={{ gap: 12 }}>
          {trackers.map((tracker) => (
            <View key={tracker.id} style={{ gap: 2 }}>
              <Body>{t(TRACKER_LABEL_KEYS[tracker.type])}</Body>
              <Caption color="subtext">
                {hintFor(tracker) || t('common.value_not_available')}
              </Caption>
            </View>
          ))}
        </View>
      </View>
    </Card>
  );
}
