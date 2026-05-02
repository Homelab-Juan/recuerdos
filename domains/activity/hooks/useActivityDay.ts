import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';

export function useActivityDay(selectedDayKey: string, limit = 800, historyDays = 365) {
  const ingestedWorkouts = useCachedQuery(api["health/workouts"].getWorkoutsForUser, { limit });
  const stepsHistory = useCachedQuery(api["health/steps"].listStepsHistory, { limit });
  const healthSetup = useCachedQuery(api["health/dashboard"].getSetupState, {});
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
