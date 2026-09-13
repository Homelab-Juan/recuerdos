import { describe, expect, it } from 'vitest';

import type { Workout } from '@/lib/types/fitness';

import {
  extractActiveEnergySeries,
  extractHeartRateSeries,
  toWorkoutSeries,
} from './series';

const HEART_RATE_SAMPLES = [
  { Avg: 100.22, Min: 96, Max: 106, date: '2026-03-05 20:56:11 +0100', units: 'count/min' },
  { avg: 97.56, Min: 96, Max: 100, date: '2026-03-05 20:57:11 +0100', units: 'count/min' },
  { Avg: 102.1, Min: 101, Max: 105, date: '2026-03-05 20:58:11 +0100', units: 'count/min' },
];

const ACTIVE_ENERGY_SAMPLES = [
  { qty: 37.18, date: '2026-03-05 20:56:11 +0100', units: 'kJ' },
  { qty: 41.5, date: '2026-03-05 20:57:11 +0100', units: 'kJ' },
];

const WORKOUT: Workout = {
  id: 'w-1',
  userId: 'user-1' as Workout['userId'],
  externalId: 'hk-1',
  dayKey: '2026-03-05',
  startedAt: 1772737007000,
  endedAt: 1772739000000,
  durationSeconds: 2198,
  name: 'Entrenamiento de Fuerza Tradicional',
  healthKitData: {
    activeEnergyBurnedKJ: 2312.5,
    avgHeartRate: 89.24,
    maxHeartRate: 130,
    minHeartRate: 86,
    heartRateData: HEART_RATE_SAMPLES,
    activeEnergyData: ACTIVE_ENERGY_SAMPLES,
  },
  source: 'public_ingestion',
  createdAt: 1,
  updatedAt: 1,
};

describe('workout time-series projection', () => {
  it('keeps every valid heart-rate sample, in stored order, with exact values', () => {
    const points = extractHeartRateSeries(WORKOUT.healthKitData);

    expect(points).toHaveLength(HEART_RATE_SAMPLES.length);
    expect(points.map((p) => p.value)).toEqual([100.22, 97.56, 102.1]);
    expect(points.map((p) => p.date)).toEqual(HEART_RATE_SAMPLES.map((s) => s.date));
  });

  it('keeps every valid active-energy sample with exact values', () => {
    const points = extractActiveEnergySeries(WORKOUT.healthKitData);

    expect(points).toHaveLength(ACTIVE_ENERGY_SAMPLES.length);
    expect(points.map((p) => p.value)).toEqual([37.18, 41.5]);
    expect(points.map((p) => p.date)).toEqual(ACTIVE_ENERGY_SAMPLES.map((s) => s.date));
  });

  it('drops malformed samples instead of fabricating values', () => {
    const points = extractHeartRateSeries({
      heartRateData: [
        { Avg: 100, date: '2026-03-05 20:56:11 +0100' },
        { Avg: Number.NaN, date: '2026-03-05 20:57:11 +0100' },
        { date: '2026-03-05 20:58:11 +0100' },
        { Avg: 101 },
        'nope',
      ],
    });

    expect(points).toEqual([{ date: '2026-03-05 20:56:11 +0100', value: 100 }]);
  });

  it('returns empty curves when the stored samples are absent', () => {
    expect(extractHeartRateSeries(undefined)).toEqual([]);
    expect(extractHeartRateSeries({})).toEqual([]);
    expect(extractActiveEnergySeries(undefined)).toEqual([]);
    expect(extractActiveEnergySeries({ activeEnergyData: 'nope' })).toEqual([]);
  });

  it('projects the flat workout with stored summary fields', () => {
    const series = toWorkoutSeries(WORKOUT);

    expect(series).toMatchObject({
      id: 'w-1',
      name: 'Entrenamiento de Fuerza Tradicional',
      dayKey: '2026-03-05',
      durationSeconds: 2198,
      avgHeartRate: 89.24,
      maxHeartRate: 130,
      minHeartRate: 86,
      activeEnergyKJ: 2312.5,
    });
    expect(series.heartRate).toHaveLength(3);
    expect(series.activeEnergy).toHaveLength(2);
  });
});
