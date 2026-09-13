import { useCurrentUserId } from '@/lib/auth';
import { eventRepository, trackerRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import type { TrackerType } from '@/lib/types/health';
import { useCallback } from 'react';

import { buildHealthTrends, type HealthTrends } from '@/domains/health/trends';

export interface HealthTrendsData {
  trends: HealthTrends;
  trackerTypes: TrackerType[];
}

const EMPTY: HealthTrendsData = {
  trends: buildHealthTrends([]),
  trackerTypes: [],
};

/**
 * Local-first read of the health trackers' events, projected to the
 * per-tracker-type trends the web health dashboard renders. Reads go
 * screen -> hook -> trackerRepository.list / eventRepository.listByTracker
 * -> SQLite. Nothing waits on auth, network, or sync.
 */
export function useHealthTrends(limit = 365) {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount('health_events');
  const query = useCallback(async (): Promise<HealthTrendsData> => {
    if (!userId) return EMPTY;
    const trackers = await trackerRepository.list(userId);
    const eventGroups = await Promise.all(
      trackers.map((tracker) =>
        eventRepository.listByTracker(userId, tracker.id, { limit }),
      ),
    );
    return {
      trends: buildHealthTrends(eventGroups.flat()),
      trackerTypes: trackers.map((tracker) => tracker.type),
    };
  }, [userId, limit]);

  return useStaleWhileRevalidate<HealthTrendsData>(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'health.trends',
    resourceKey: `limit=${limit}`,
    refreshKey: writeCount,
  });
}
