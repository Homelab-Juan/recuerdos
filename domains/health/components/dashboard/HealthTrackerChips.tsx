import { t } from '@/i18n';
import type { HealthTracker } from '@/lib/types/health';
import { Chip } from '@/shared/ui/components/Chip';
import { View } from 'react-native';

import { TRACKER_LABEL_KEYS } from './HealthTrackerList';

type HealthTrackerChipsProps = {
  trackers: HealthTracker[];
};

/**
 * Health home mobile rendition (plan §2.4): the enabled-trackers chip
 * row above the timeline. Presentational — data comes from
 * `useHealthHome`.
 */
export function HealthTrackerChips({ trackers }: HealthTrackerChipsProps) {
  return (
    <View role="list" aria-label={t('health.home_trackers_title')} className="flex-row flex-wrap gap-2">
      {trackers.map((tracker) => (
        <Chip key={tracker.id}>
          {t(TRACKER_LABEL_KEYS[tracker.type])}
        </Chip>
      ))}
    </View>
  );
}
