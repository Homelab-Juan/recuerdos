import { describe, expect, it } from 'vitest';
import type { CalendarAssignment, Routine } from '@/lib/types/fitness';
import type { UserId } from '@/lib/types/branded';
import { buildPlanVsActualHeatmap, type PlanVsActualVolumeRow } from './planVsActual';

function routine(id: string, name: string): Routine {
  return {
    id: id as Routine['id'],
    userId: 'user-1' as UserId,
    name,
    exercises: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

function assignment(dayKey: string, routineId: string): CalendarAssignment {
  return {
    id: `a-${dayKey}`,
    userId: 'user-1' as UserId,
    dayKey,
    routineId: routineId as CalendarAssignment['routineId'],
    createdAt: 0,
    updatedAt: 0,
  };
}

function volume(dayKey: string, value: number): PlanVsActualVolumeRow {
  return { dayKey, volume: value };
}

const ROUTINES = [routine('r-1', 'Fuerza'), routine('r-2', 'Volumen')];

describe('buildPlanVsActualHeatmap', () => {
  it('returns the empty projection when neither stream has rows', () => {
    expect(buildPlanVsActualHeatmap(ROUTINES, [], [])).toEqual({
      hasData: false,
      startMonthKey: null,
      endMonthKey: null,
      months: [],
      plannedDays: 0,
      actualDays: 0,
      bothDays: 0,
      actualByDay: [],
    });
  });

  it('derives each cell state from the stored rows exactly, without interpolating uncovered days', () => {
    const heatmap = buildPlanVsActualHeatmap(
      ROUTINES,
      [
        assignment('2026-02-23', 'r-1'),
        assignment('2026-03-01', 'r-2'),
        assignment('2026-03-25', 'r-1'),
      ],
      [volume('2026-03-05', 420), volume('2026-03-25', 180)],
    );

    const byDayKey = new Map(heatmap.months.flatMap((m) => m.cells).map((c) => [c.dayKey, c]));

    expect(byDayKey.get('2026-02-23')).toMatchObject({
      state: 'planned',
      routineNames: ['Fuerza'],
      volume: null,
    });
    expect(byDayKey.get('2026-03-01')).toMatchObject({
      state: 'planned',
      routineNames: ['Volumen'],
      volume: null,
    });
    expect(byDayKey.get('2026-03-05')).toMatchObject({
      state: 'actual',
      routineNames: [],
      volume: 420,
    });
    expect(byDayKey.get('2026-03-25')).toMatchObject({
      state: 'both',
      routineNames: ['Fuerza'],
      volume: 180,
    });

    // Uncovered days inside the data range stay empty — never interpolated.
    expect(byDayKey.get('2026-02-24')).toMatchObject({ state: 'empty', routineNames: [], volume: null });
    expect(byDayKey.get('2026-03-04')).toMatchObject({ state: 'empty', routineNames: [], volume: null });
    expect(byDayKey.get('2026-03-10')).toMatchObject({ state: 'empty', routineNames: [], volume: null });
    expect(heatmap.actualByDay).toEqual([
      { dayKey: '2026-03-05', volume: 420 },
      { dayKey: '2026-03-25', volume: 180 },
    ]);
    expect(heatmap.plannedDays).toBe(3);
    expect(heatmap.actualDays).toBe(2);
    expect(heatmap.bothDays).toBe(1);
  });

  it('spans the union of both streams from first to last month, thin overlap included', () => {
    const heatmap = buildPlanVsActualHeatmap(
      ROUTINES,
      [assignment('2025-03-15', 'r-1'), assignment('2026-07-24', 'r-1')],
      [volume('2026-02-23', 10), volume('2026-03-25', 20)],
    );

    expect(heatmap.hasData).toBe(true);
    expect(heatmap.startMonthKey).toBe('2025-03');
    expect(heatmap.endMonthKey).toBe('2026-07');
    expect(heatmap.months[0].monthKey).toBe('2025-03');
    expect(heatmap.months[heatmap.months.length - 1].monthKey).toBe('2026-07');
    // 2025-03 → 2026-07 inclusive is 17 months.
    expect(heatmap.months).toHaveLength(17);
    // Months keep exactly their calendar days (February 2026: 28 cells).
    const feb = heatmap.months.find((m) => m.monthKey === '2026-02');
    expect(feb?.daysInMonth).toBe(28);
    expect(feb?.cells).toHaveLength(28);
  });

  it('sums multiple volume rows for the same day and keeps the actual stream order-sorted', () => {
    const heatmap = buildPlanVsActualHeatmap(
      [],
      [],
      [volume('2026-03-02', 30), volume('2026-02-23', 10), volume('2026-03-02', 12)],
    );

    expect(heatmap.actualByDay).toEqual([
      { dayKey: '2026-02-23', volume: 10 },
      { dayKey: '2026-03-02', volume: 42 },
    ]);
    expect(heatmap.actualDays).toBe(2);
  });

  it('resolves routine names, keeps unnamed plans planned, and drops malformed rows', () => {
    const heatmap = buildPlanVsActualHeatmap(
      [routine('r-1', 'Fuerza')],
      [
        assignment('2026-03-01', 'r-1'),
        assignment('2026-03-01', 'r-unknown'),
        assignment('not-a-day-key', 'r-1'),
      ],
      [volume('bad', 5), volume('2026-03-03', Number.NaN)],
    );

    const byDayKey = new Map(heatmap.months.flatMap((m) => m.cells).map((c) => [c.dayKey, c]));
    expect(byDayKey.get('2026-03-01')).toMatchObject({ state: 'planned', routineNames: ['Fuerza'] });
    expect(byDayKey.get('2026-03-03')).toMatchObject({ state: 'empty', volume: null });
    expect(heatmap.actualDays).toBe(0);
    expect(heatmap.plannedDays).toBe(1);
    expect(heatmap.startMonthKey).toBe('2026-03');
  });

  it('keeps both streams visible when only one of them has data', () => {
    const onlyLogs = buildPlanVsActualHeatmap([], [], [volume('2026-03-25', 10)]);
    expect(onlyLogs.hasData).toBe(true);
    expect(onlyLogs.startMonthKey).toBe('2026-03');
    expect(onlyLogs.endMonthKey).toBe('2026-03');
    expect(onlyLogs.months).toHaveLength(1);

    const onlyPlans = buildPlanVsActualHeatmap(ROUTINES, [assignment('2025-03-15', 'r-2')], []);
    expect(onlyPlans.hasData).toBe(true);
    expect(onlyPlans.startMonthKey).toBe('2025-03');
    expect(onlyPlans.actualDays).toBe(0);
    expect(onlyPlans.actualByDay).toEqual([]);
  });
});
