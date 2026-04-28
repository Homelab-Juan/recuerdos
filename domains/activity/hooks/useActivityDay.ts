import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

export function useActivityDay(selectedDayKey: string, limit = 800, historyDays = 365) {
  const ingestedWorkouts = useCachedQuery(api.health.getWorkoutsForUser, { limit });
  const stepsHistory = useCachedQuery(api.health.listStepsHistory, { limit });
  const healthSetup = useCachedQuery(api.health.getSetupState, {});
  const stepsDashboard = useCachedQuery(
    api.health.getDashboard,
    healthSetup?.isConfigured ? { dayKey: selectedDayKey, historyDays } : 'skip',
  );

  return {
    ingestedWorkouts,
    stepsHistory,
    healthSetup,
    stepsDashboard,
  };
}
