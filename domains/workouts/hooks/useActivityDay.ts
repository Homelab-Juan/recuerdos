import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { useEffect, useState } from 'react';
import type { Workout } from '@/lib/types/fitness';

export function useActivityDay(selectedDayKey: string, limit = 90, historyDays = 90) {
  const userId = useCurrentUserId();
  const monthKey = selectedDayKey.substring(0, 7);

  // Ingested workouts from local repository
  const [ingestedWorkouts, setIngestedWorkouts] = useState<Workout[] | undefined>(undefined);

  useEffect(() => {
    if (!userId) { setIngestedWorkouts(undefined); return; }
    let cancelled = false;
    workoutRepository.listWorkouts(userId, { userId: userId as any, limit }).then((data) => {
      if (cancelled) return;
      setIngestedWorkouts(data);
    });
    return () => { cancelled = true; };
  }, [userId, limit]);

  // Health/steps data still from Convex (will be migrated in tasks 09-10)
  const stepsHistory = useCachedQuery(api["health/steps"].listStepsHistory, { limit });
  const healthSetup = useCachedQuery(api["health/dashboard"].getSetupState, { monthKey });
  const stepsDashboard = useCachedQuery(
    api["health/dashboard"].getDashboard,
    healthSetup?.isConfigured ? { dayKey: selectedDayKey, historyDays } : 'skip',
  );

  return {
    ingestedWorkouts,
    stepsHistory,
    healthSetup,
    stepsDashboard,
  };
}