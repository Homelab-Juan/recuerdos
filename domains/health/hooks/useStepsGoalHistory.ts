import { useCurrentUserId } from '@/lib/auth';
import { eventRepository, trackerRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useStaleWhileRevalidate } from '@/shared/hooks';
import { useCallback } from 'react';

import { buildStepsGoalHistory, type StepsGoalHistory } from '@/domains/health/stepsGoalHistory';

const EMPTY: StepsGoalHistory = {
  hasTracker: false,
  defaultDailyGoal: null,
  goalChanges: [],
  steps: [],
};

/**
 * Local-first read of the steps tracker's stored goal history and actual
 * steps. Reads go screen -> hook -> trackerRepository.list /
 * eventRepository.listByTracker -> SQLite. Nothing waits on auth, network, or
 * sync.
 */
export function useStepsGoalHistory(limit = 365) {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['health_trackers', 'health_events']);
  const query = useCallback(async (): Promise<StepsGoalHistory> => {
    if (!userId) return EMPTY;
    const [stepsTracker] = await trackerRepository.list(userId, { type: 'steps' });
    if (!stepsTracker) return EMPTY;
    const events = await eventRepository.listByTracker(userId, stepsTracker.id, { limit });
    return buildStepsGoalHistory(stepsTracker, events);
  }, [userId, limit]);

  return useStaleWhileRevalidate<StepsGoalHistory>(query, {
    enabled: Boolean(userId),
    userId: userId ?? undefined,
    queryKey: 'health.steps_goal_history',
    resourceKey: `limit=${limit}`,
    refreshKey: writeCount,
  });
}
