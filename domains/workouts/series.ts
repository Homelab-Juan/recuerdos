import type { Workout } from '@/lib/types/fitness';

export type WorkoutSeriesPoint = { date: string; value: number };

/**
 * Flat, view-ready projection of `fitness_workouts.healthKitData`.
 *
 * This is a pure read projection: every curve point is one stored
 * `heartRateData` / `activeEnergyData` sample, in stored order. No smoothing,
 * sampling, or aggregation is applied, so a series length always equals the
 * number of valid samples the repository returned for that workout.
 */
export type WorkoutSeries = {
  id: string;
  name: string;
  dayKey: string;
  startedAt: number;
  durationSeconds: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  minHeartRate?: number;
  activeEnergyKJ?: number;
  heartRate: WorkoutSeriesPoint[];
  activeEnergy: WorkoutSeriesPoint[];
};

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function extractHeartRateSeries(
  healthKit: Record<string, unknown> | undefined,
): WorkoutSeriesPoint[] {
  const raw = healthKit?.heartRateData;
  if (!Array.isArray(raw)) return [];
  const points: WorkoutSeriesPoint[] = [];
  for (const sample of raw) {
    if (!sample || typeof sample !== 'object') continue;
    const record = sample as Record<string, unknown>;
    const value = finiteNumber(record.Avg) ?? finiteNumber(record.avg);
    const date = nonEmptyString(record.date);
    if (value === undefined || date === undefined) continue;
    points.push({ date, value });
  }
  return points;
}

export function extractActiveEnergySeries(
  healthKit: Record<string, unknown> | undefined,
): WorkoutSeriesPoint[] {
  const raw = healthKit?.activeEnergyData;
  if (!Array.isArray(raw)) return [];
  const points: WorkoutSeriesPoint[] = [];
  for (const sample of raw) {
    if (!sample || typeof sample !== 'object') continue;
    const record = sample as Record<string, unknown>;
    const value = finiteNumber(record.qty);
    const date = nonEmptyString(record.date);
    if (value === undefined || date === undefined) continue;
    points.push({ date, value });
  }
  return points;
}

export function toWorkoutSeries(workout: Workout): WorkoutSeries {
  const healthKit = workout.healthKitData;
  return {
    id: workout.id,
    name: workout.name,
    dayKey: workout.dayKey,
    startedAt: workout.startedAt,
    durationSeconds: workout.durationSeconds,
    avgHeartRate: finiteNumber(healthKit?.avgHeartRate),
    maxHeartRate: finiteNumber(healthKit?.maxHeartRate),
    minHeartRate: finiteNumber(healthKit?.minHeartRate),
    activeEnergyKJ: finiteNumber(healthKit?.activeEnergyBurnedKJ),
    heartRate: extractHeartRateSeries(healthKit),
    activeEnergy: extractActiveEnergySeries(healthKit),
  };
}
