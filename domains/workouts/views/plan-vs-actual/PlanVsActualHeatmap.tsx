import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import type { PlanVsActualCell, PlanVsActualMonth } from '@/domains/workouts/planVsActual';
import { Text } from './ui/text';

const STATE_CLASSES: Record<PlanVsActualCell['state'], string> = {
  planned: 'bg-accent',
  actual: 'bg-primary',
  both: 'bg-success',
  empty: 'bg-surface-container-low',
};

const LEGEND_ITEMS: Array<{ state: PlanVsActualCell['state']; labelKey: string }> = [
  { state: 'planned', labelKey: 'workouts.plan_vs_actual_legend_planned' },
  { state: 'actual', labelKey: 'workouts.plan_vs_actual_legend_actual' },
  { state: 'both', labelKey: 'workouts.plan_vs_actual_legend_both' },
  { state: 'empty', labelKey: 'workouts.plan_vs_actual_legend_empty' },
];

const volumeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function monthLabel(monthKey: string): string {
  try {
    const [year, month] = monthKey.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(
      new Date(year, month - 1, 1),
    );
  } catch {
    return monthKey;
  }
}

function cellLabel(cell: PlanVsActualCell): string {
  const date = formatDisplayDate(cell.dayKey);
  const routine = cell.routineNames.join(', ');
  const volume = cell.volume !== null ? volumeFormat.format(cell.volume) : '0';

  switch (cell.state) {
    case 'planned':
      return routine
        ? t('workouts.plan_vs_actual_cell_planned', { date, routine })
        : t('workouts.plan_vs_actual_cell_planned_unnamed', { date });
    case 'actual':
      return t('workouts.plan_vs_actual_cell_actual', { date, volume });
    case 'both':
      return routine
        ? t('workouts.plan_vs_actual_cell_both', { date, routine, volume })
        : t('workouts.plan_vs_actual_cell_both_unnamed', { date, volume });
    case 'empty':
      return t('workouts.plan_vs_actual_cell_empty', { date });
  }
}

function isCellElement(element: Element | null | undefined): element is HTMLElement {
  if (!element) return false;
  return typeof element.matches === 'function' && element.matches('[role="cell"]');
}

const cellId = (dayKey: string) => `pvac-cell-${dayKey}`;

/**
 * D1 plan-vs-actual year heatmap: `role="grid"` with a header row (corner +
 * day numbers), one `role="row"` per month (`rowheader` = month, one `cell`
 * per day — `cell` is the ARIA 1.2 canonical name of `gridcell`, and the form
 * RN 0.86's `Role` union types), named cells (date + state + routine/volume)
 * and roving tabindex
 * with ArrowLeft/Right (day), ArrowUp/Down (month at the same day), Home/End
 * (first/last day of the month) — the in-house grid keyboard pattern from
 * `SwipeableTabs` (web DOM keydown listener; RNW exposes no RN keyboard events).
 */
export function PlanVsActualHeatmap({ months }: { months: PlanVsActualMonth[] }) {
  const gridRef = useRef<View>(null);
  const [focusedDayKey, setFocusedDayKey] = useState<string | null>(
    months[0]?.cells[0]?.dayKey ?? null,
  );

  const monthsRef = useRef(months);
  useEffect(() => {
    monthsRef.current = months;
  }, [months]);

  const cellPositions = useMemo(() => {
    const positions = new Map<string, { monthIndex: number; dayIndex: number }>();
    months.forEach((month, monthIndex) =>
      month.cells.forEach((cell, dayIndex) => positions.set(cell.dayKey, { monthIndex, dayIndex })),
    );
    return positions;
  }, [months]);

  const positionsRef = useRef(cellPositions);
  useEffect(() => {
    positionsRef.current = cellPositions;
  }, [cellPositions]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = gridRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const onKeyDown = (event: KeyboardEvent) => {
      const { key } = event;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;

      const monthsNow = monthsRef.current;
      if (monthsNow.length === 0) return;

      const target = event.target as Element | null;
      const current = isCellElement(target?.closest?.('[role="cell"]'))
        ? (target.closest('[role="cell"]') as Element)
        : isCellElement(document.activeElement)
          ? (document.activeElement as Element)
          : null;

      const currentDayKey = current?.getAttribute('id')?.replace(/^pvac-cell-/, '') ?? null;
      const currentPos = currentDayKey ? positionsRef.current.get(currentDayKey) : undefined;

      let next: { monthIndex: number; dayIndex: number } | undefined;
      if (currentPos) {
        const lastDayOf = (monthIndex: number) => monthsNow[monthIndex].daysInMonth - 1;
        if (key === 'ArrowLeft') next = { ...currentPos, dayIndex: Math.max(0, currentPos.dayIndex - 1) };
        else if (key === 'ArrowRight')
          next = { ...currentPos, dayIndex: Math.min(lastDayOf(currentPos.monthIndex), currentPos.dayIndex + 1) };
        else if (key === 'ArrowUp' && currentPos.monthIndex > 0)
          next = { monthIndex: currentPos.monthIndex - 1, dayIndex: Math.min(currentPos.dayIndex, lastDayOf(currentPos.monthIndex - 1)) };
        else if (key === 'ArrowDown' && currentPos.monthIndex < monthsNow.length - 1)
          next = { monthIndex: currentPos.monthIndex + 1, dayIndex: Math.min(currentPos.dayIndex, lastDayOf(currentPos.monthIndex + 1)) };
        else if (key === 'Home') next = { ...currentPos, dayIndex: 0 };
        else if (key === 'End') next = { ...currentPos, dayIndex: lastDayOf(currentPos.monthIndex) };
        else return;
      } else if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'Home') {
        next = { monthIndex: 0, dayIndex: 0 };
      } else return;

      const targetCell = monthsNow[next.monthIndex]?.cells[next.dayIndex];
      if (!targetCell) return;
      event.preventDefault();
      setFocusedDayKey(targetCell.dayKey);
      const element = node.querySelector<HTMLElement>(`#${cellId(targetCell.dayKey)}`);
      element?.focus();
    };

    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-2">
        {LEGEND_ITEMS.map((item) => (
          <View key={item.state} className="flex-row items-center gap-1.5">
            <View className={cn('h-3.5 w-3.5 rounded-[2px]', STATE_CLASSES[item.state])} />
            <Text variant="small">{t(item.labelKey)}</Text>
          </View>
        ))}
      </View>

      <View
        ref={gridRef}
        role="grid"
        aria-label={t('workouts.plan_vs_actual_grid_label')}
        className="mt-3 flex-col"
      >
        <View role="row" className="flex-row items-center gap-px">
          <View role="columnheader" className="w-16 pr-1">
            <Text variant="small" className="text-subtext">
              {t('workouts.plan_vs_actual_column_month')}
            </Text>
          </View>
          {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
            <View key={day} role="columnheader" className="h-3.5 w-3.5 justify-center">
              {day === 1 || day % 5 === 0 ? (
                <Text className="text-center text-subtext text-[8px] leading-3.5">{day}</Text>
              ) : null}
            </View>
          ))}
        </View>

        {months.map((month) => (
          <View key={month.monthKey} role="row" className="mt-px flex-row items-center gap-px">
            <View role="rowheader" className="w-16 pr-1">
              <Text variant="small" className="text-subtext">
                {monthLabel(month.monthKey)}
              </Text>
            </View>
            {month.cells.map((cell) => (
              <View
                key={cell.dayKey}
                {...({
                  id: cellId(cell.dayKey),
                  role: 'cell' as const,
                  'aria-label': cellLabel(cell),
                  tabIndex: cell.dayKey === focusedDayKey ? 0 : -1,
                } as const)}
                className={cn('h-3.5 w-3.5 rounded-[2px]', STATE_CLASSES[cell.state])}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
