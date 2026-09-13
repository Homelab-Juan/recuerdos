import type { CalendarAssignment, Routine } from '@/lib/types/fitness';

/**
 * Pure, view-ready projection of the two independent training streams into a
 * plan-vs-actual year heatmap:
 *
 * - Planned: `fitness_calendar_assignments` (one routine assigned per day).
 * - Actual: `fitness_workout_logs` (per-day volume `SUM(reps × weight)`, the
 *   same read `workoutRepository.getVolumeForRange` performs).
 *
 * Read-only and honest: every cell state is derived from a stored row for that
 * exact `dayKey`, and the month range spans the union of the two streams
 * (rounded to full months). Days without a row in a stream render as empty —
 * no smoothing, sampling, interpolation, or cross-stream derivation.
 */

export type PlanVsActualCellState = 'planned' | 'actual' | 'both' | 'empty';

export interface PlanVsActualCell {
  dayKey: string;
  state: PlanVsActualCellState;
  /** Routine names assigned to this day (deduped, in assignment order). */
  routineNames: string[];
  /** Per-day `SUM(reps × weight)` of the workout log rows, or null when none. */
  volume: number | null;
}

export interface PlanVsActualMonth {
  /** `YYYY-MM`. */
  monthKey: string;
  daysInMonth: number;
  /** One cell per existing day of the month (1..daysInMonth). */
  cells: PlanVsActualCell[];
}

export interface PlanVsActualLoggedDay {
  dayKey: string;
  volume: number;
}

export interface PlanVsActualHeatmap {
  hasData: boolean;
  startMonthKey: string | null;
  endMonthKey: string | null;
  months: PlanVsActualMonth[];
  plannedDays: number;
  actualDays: number;
  bothDays: number;
  /** One entry per dayKey with at least one workout log row, in dayKey order. */
  actualByDay: PlanVsActualLoggedDay[];
}

export interface PlanVsActualVolumeRow {
  dayKey: string;
  volume: number;
}

const EMPTY: PlanVsActualHeatmap = {
  hasData: false,
  startMonthKey: null,
  endMonthKey: null,
  months: [],
  plannedDays: 0,
  actualDays: 0,
  bothDays: 0,
  actualByDay: [],
};

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function monthKeyOf(dayKey: string): string {
  return dayKey.slice(0, 7);
}

function daysInCalendarMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

export function buildPlanVsActualHeatmap(
  routines: Routine[],
  assignments: CalendarAssignment[],
  volumes: PlanVsActualVolumeRow[],
): PlanVsActualHeatmap {
  const routineName = new Map(routines.map((r) => [r.id, r.name]));

  const planned = new Map<string, string[]>();
  for (const assignment of assignments) {
    if (!DAY_KEY.test(assignment.dayKey)) continue;
    const name = routineName.get(assignment.routineId);
    const names = planned.get(assignment.dayKey) ?? [];
    if (name && name.trim() !== '' && !names.includes(name)) names.push(name);
    planned.set(assignment.dayKey, names);
  }

  const volumeByDay = new Map<string, number>();
  for (const row of volumes) {
    if (!DAY_KEY.test(row.dayKey)) continue;
    if (typeof row.volume !== 'number' || !Number.isFinite(row.volume)) continue;
    volumeByDay.set(row.dayKey, (volumeByDay.get(row.dayKey) ?? 0) + row.volume);
  }

  if (planned.size === 0 && volumeByDay.size === 0) return EMPTY;

  const allDayKeys = [...planned.keys(), ...volumeByDay.keys()].sort();
  const [startYear, startMonth] = monthKeyOf(allDayKeys[0]).split('-').map(Number);
  const [endYear, endMonth] = monthKeyOf(allDayKeys[allDayKeys.length - 1]).split('-').map(Number);

  const months: PlanVsActualMonth[] = [];
  let plannedDays = 0;
  let actualDays = 0;
  let bothDays = 0;

  for (let year = startYear, month = startMonth; year < endYear || (year === endYear && month <= endMonth); ) {
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const days = daysInCalendarMonth(year, month);
    const cells: PlanVsActualCell[] = [];

    for (let day = 1; day <= days; day++) {
      const dayKey = `${monthKey}-${String(day).padStart(2, '0')}`;
      const names = planned.get(dayKey);
      const volume = volumeByDay.get(dayKey);
      const isPlanned = names !== undefined;
      const isActual = volume !== undefined;

      if (isPlanned) plannedDays += 1;
      if (isActual) actualDays += 1;
      if (isPlanned && isActual) bothDays += 1;

      cells.push({
        dayKey,
        state: isPlanned && isActual ? 'both' : isPlanned ? 'planned' : isActual ? 'actual' : 'empty',
        routineNames: names ?? [],
        volume: volume ?? null,
      });
    }

    months.push({ monthKey, daysInMonth: days, cells });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  const actualByDay: PlanVsActualLoggedDay[] = [...volumeByDay.entries()]
    .map(([dayKey, volume]) => ({ dayKey, volume }))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  return {
    hasData: true,
    startMonthKey: monthKeyOf(allDayKeys[0]),
    endMonthKey: monthKeyOf(allDayKeys[allDayKeys.length - 1]),
    months,
    plannedDays,
    actualDays,
    bothDays,
    actualByDay,
  };
}
