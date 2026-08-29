import { useMemo } from 'react';

import { useHealthTimeline } from '@/domains/health';
import { useWorkoutDay } from '@/domains/workouts';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
import { t } from '@/i18n';

import type { ActivityCard, SummaryMetric } from '../types/activity.types';

export function useActivityOverview(selectedDayKey: string): readonly ActivityCard[] {
  const workoutDay = useWorkoutDay(selectedDayKey, false, 0);
  const healthTimeline = useHealthTimeline(true, selectedDayKey, 60, true);

  const latestHealthDayKey = useMemo(() => {
    const dayKeys = [
      ...(healthTimeline.weightHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.measurementHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.healthMeasurementHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.injectionCycles ?? []).map((entry) => entry.injection.dayKey),
    ].filter((dayKey): dayKey is string => typeof dayKey === 'string');

    if (dayKeys.length === 0) {
      return undefined;
    }

    return dayKeys.reduce((latest, current) => (current > latest ? current : latest));
  }, [healthTimeline.healthMeasurementHistory, healthTimeline.injectionCycles, healthTimeline.measurementHistory, healthTimeline.weightHistory]);

  const workoutName = workoutDay.displayContext?.routine.name;
  const workoutSteps = workoutDay.stepsForSelectedDay;
  const workoutMetrics = useMemo<readonly SummaryMetric[]>(
    () => [
      { label: t('activity.today_routine'), value: workoutName ?? t('activity.no_routine') },
      // Keep the card visible while local data is being read; data loading is
      // a value state, not a screen state.
      { label: t('health.steps_module_title'), value: workoutDay.isLoading ? '—' : new Intl.NumberFormat().format(workoutSteps) },
    ],
    [workoutDay.isLoading, workoutName, workoutSteps],
  );

  const healthLoading =
    healthTimeline.weightHistory === undefined ||
    healthTimeline.measurementHistory === undefined ||
    healthTimeline.healthMeasurementHistory === undefined;

  const healthRecordCount =
    (healthTimeline.weightHistory?.length ?? 0) +
    (healthTimeline.measurementHistory?.length ?? 0) +
    (healthTimeline.healthMeasurementHistory?.length ?? 0);

  const healthMetrics = useMemo<readonly SummaryMetric[]>(
    () => [
      {
        label: t('activity.last_record'),
        value: latestHealthDayKey ? formatDisplayDate(latestHealthDayKey) : t('activity.no_records'),
      },
      {
        label: t('activity.tracking'),
        value: healthLoading ? '—' : `${healthRecordCount} ${t('activity.records')}`,
      },
    ],
    [healthLoading, healthRecordCount, latestHealthDayKey],
  );

  return useMemo(
    () => [
      {
        id: 'exercise',
        title: t('tabs.workouts'),
        subtitle: t('common.day_today'),
        href: '/workouts',
        metrics: workoutMetrics,
      },
      {
        id: 'health',
        title: t('tabs.health'),
        subtitle: t('activity.recent_activity'),
        href: '/health',
        metrics: healthMetrics,
      },
    ],
    [healthMetrics, workoutMetrics],
  );
}
