import { describe, expect, it } from 'vitest';
import type { HealthEvent } from '@/lib/types/health';
import type { UserId } from '@/lib/types/branded';
import { buildHealthTrends, measurementUnit } from './trends';

function event(partial: {
  id: string;
  trackerType: HealthEvent['trackerType'];
  occurredAt: number;
  dayKey: string;
  data: HealthEvent['data'];
}): HealthEvent {
  return {
    id: partial.id,
    userId: 'user-1' as UserId,
    trackerId: `tracker-${partial.trackerType}`,
    trackerType: partial.trackerType,
    occurredAt: partial.occurredAt,
    dayKey: partial.dayKey,
    data: partial.data,
    createdAt: partial.occurredAt,
    updatedAt: partial.occurredAt,
  };
}

describe('buildHealthTrends', () => {
  it('projects each tracker type into its own series in occurredAt order', () => {
    const trends = buildHealthTrends([
      event({
        id: 's2',
        trackerType: 'steps',
        occurredAt: 200,
        dayKey: '2026-04-02',
        data: { entryType: 'steps', steps: 10386 },
      }),
      event({
        id: 'w1',
        trackerType: 'weight',
        occurredAt: 150,
        dayKey: '2026-04-01',
        data: { entryType: 'weight', weight: 95 },
      }),
      event({
        id: 's1',
        trackerType: 'steps',
        occurredAt: 100,
        dayKey: '2026-04-01',
        data: { entryType: 'steps', steps: 2197 },
      }),
    ]);

    expect(trends.steps.map((p) => p.value)).toEqual([2197, 10386]);
    expect(trends.weight.map((p) => p.value)).toEqual([95]);
    expect(trends.calories).toEqual([]);
  });

  it('keeps measurement fields in separate unit-scoped series', () => {
    const trends = buildHealthTrends([
      event({
        id: 'm1',
        trackerType: 'measurement',
        occurredAt: 100,
        dayKey: '2026-04-10',
        data: { entryType: 'measurements', body_fat: 24.5, waist: 92, hips: 101 },
      }),
    ]);

    expect(trends.measurements.map((s) => [s.field, s.unit])).toEqual([
      ['body_fat', '%'],
      ['hips', 'cm'],
      ['waist', 'cm'],
    ]);
    expect(trends.measurements[0].points[0].value).toBe(24.5);
  });

  it('parses injections without inventing a mixed-unit trend', () => {
    const trends = buildHealthTrends([
      event({
        id: 'i1',
        trackerType: 'medication',
        occurredAt: 300,
        dayKey: '2026-04-03',
        data: {
          entryType: 'health',
          subType: 'injection',
          payload: { medication: 'metformin', doseMg: 500, site: 'left_arm' },
        },
      }),
    ]);

    expect(trends.injections).toEqual([
      {
        id: 'i1',
        dayKey: '2026-04-03',
        occurredAt: 300,
        medication: 'metformin',
        doseMg: 500,
        site: 'left_arm',
      },
    ]);
  });

  it('projects blood-pressure values as named series with the payload unit', () => {
    const trends = buildHealthTrends([
      event({
        id: 'bp1',
        trackerType: 'measurement',
        occurredAt: 400,
        dayKey: '2026-04-04',
        data: {
          entryType: 'health',
          subType: 'blood_pressure',
          payload: { type: 'blood_pressure', unit: 'mmHg', values: { systolic: 120, diastolic: 80 } },
        },
      }),
    ]);

    expect(trends.measurements.map((s) => [s.field, s.unit])).toEqual([
      ['blood_pressure.diastolic', 'mmHg'],
      ['blood_pressure.systolic', 'mmHg'],
    ]);
  });

  it('drops malformed samples instead of charting NaN', () => {
    const trends = buildHealthTrends([
      event({
        id: 'bad',
        trackerType: 'weight',
        occurredAt: 100,
        dayKey: '2026-04-01',
        data: { entryType: 'weight', weight: Number.NaN },
      }),
      event({
        id: 'good',
        trackerType: 'weight',
        occurredAt: 200,
        dayKey: '2026-04-02',
        data: { entryType: 'weight', weight: 94 },
      }),
    ]);

    expect(trends.weight.map((p) => p.value)).toEqual([94]);
  });

  it('returns empty structures for no events', () => {
    expect(buildHealthTrends([])).toEqual({
      steps: [],
      weight: [],
      calories: [],
      measurements: [],
      injections: [],
    });
  });
});

describe('measurementUnit', () => {
  it('uses percent for body fat and centimetres for the rest', () => {
    expect(measurementUnit('body_fat')).toBe('%');
    expect(measurementUnit('waist')).toBe('cm');
    expect(measurementUnit('unknown_field')).toBe('cm');
  });
});
