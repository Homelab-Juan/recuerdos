import { useMemo } from 'react';

import { useHealthTimeline } from '@/domains/health/hooks/useHealthTimeline';
import { useWorkoutDay } from '@/domains/workouts/hooks/useWorkoutDay';
import { formatDisplayDate } from '@/utils/dateUtils';

type SummaryMetric = {
  label: string;
  value: string;
};

export type ActivityCard = {
  id: 'exercise' | 'health';
  title: string;
  subtitle: string;
  href: '/workouts' | '/health';
  metrics: readonly SummaryMetric[];
};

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
      { label: 'Rutina de hoy', value: workoutName ?? 'Sin rutina asignada' },
      { label: 'Pasos', value: workoutDay.isLoading ? 'Cargando...' : new Intl.NumberFormat().format(workoutSteps) },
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
        label: 'Ultimo registro',
        value: latestHealthDayKey ? formatDisplayDate(latestHealthDayKey) : 'Sin registros',
      },
      {
        label: 'Seguimiento',
        value: healthLoading ? 'Cargando...' : `${healthRecordCount} registros`,
      },
    ],
    [healthLoading, healthRecordCount, latestHealthDayKey],
  );

  return useMemo(
    () => [
      {
        id: 'exercise',
        title: 'Ejercicio',
        subtitle: 'Hoy',
        href: '/workouts',
        metrics: workoutMetrics,
      },
      {
        id: 'health',
        title: 'Salud',
        subtitle: 'Actividad reciente',
        href: '/health',
        metrics: healthMetrics,
      },
    ],
    [healthMetrics, workoutMetrics],
  );
}
