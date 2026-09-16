import { t } from '@/i18n';
import { usePlanVsActualHeatmap } from '@/domains/workouts/hooks';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Screen } from '@/shared/ui/layout';
import { formatDisplayDate, getTodayKey } from '@/shared/utils/dateUtils';
import { useMemo } from 'react';
import { View } from 'react-native';

import { PlanVsActualHeatmap } from './PlanVsActualHeatmap';
import { Card, CardContent } from './ui/card';
import { Separator } from './ui/separator';
import { Text } from './ui/text';

const volumeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function ActualActivityTable({
  rows,
}: {
  rows: Array<{ dayKey: string; volume: number }>;
}) {
  return (
    <View
      role="table"
      aria-label={t('workouts.plan_vs_actual_table_label')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('workouts.plan_vs_actual_column_date')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('workouts.plan_vs_actual_column_volume')}</Text>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((row) => (
          <View key={row.dayKey} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Text variant="small">{formatDisplayDate(row.dayKey)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{volumeFormat.format(row.volume)}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function PlanVsActualView() {
  const result = usePlanVsActualHeatmap();
  const data = result.data;

  // GA2 (audit §6.5, proposal §6.14): the year strip (one row per populated
  // month) is the desktop rendition; the mobile summary shows the current
  // month plus the dataset totals. If the current month has no data yet the
  // most recent populated month stands in, so the summary is never a blank
  // grid. Large-font mode keeps the full stacked content at either width.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isSummary = !wide && !singleColumn;

  const monthsToRender = useMemo(() => {
    if (!isSummary || !data?.hasData) return data?.months ?? [];
    const currentMonthKey = getTodayKey().substring(0, 7);
    const current = data.months.find((month) => month.monthKey === currentMonthKey);
    return [current ?? data.months[data.months.length - 1]];
  }, [isSummary, data]);

  if (!data?.hasData) {
    return (
      <Screen scrollable contentClassName="gap-6">
        <View className="gap-1">
          <Text variant="h1" className="text-left">
            {t('workouts.plan_vs_actual_title')}
          </Text>
          <Text variant="muted">{t('workouts.plan_vs_actual_subtitle')}</Text>
        </View>
        <Card>
          <CardContent>
            <Text variant="muted">{t('workouts.plan_vs_actual_empty')}</Text>
          </CardContent>
        </Card>
      </Screen>
    );
  }

  const { plannedDays, actualDays, bothDays, actualByDay } = data;

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('workouts.plan_vs_actual_title')}
        </Text>
        <Text variant="muted">{t('workouts.plan_vs_actual_subtitle')}</Text>
        <Text variant="muted">{t('workouts.plan_vs_actual_caveat')}</Text>
      </View>

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('workouts.plan_vs_actual_section_heatmap')}
        </Text>
        <Card>
          <CardContent className="gap-3">
            <PlanVsActualHeatmap months={monthsToRender} />
            <Separator />
            <Text variant="muted">
              {t('workouts.plan_vs_actual_stats', {
                planned: plannedDays,
                actual: actualDays,
                both: bothDays,
              })}
            </Text>
          </CardContent>
        </Card>
      </View>

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('workouts.plan_vs_actual_section_actual')}
        </Text>
        <Card>
          <CardContent className="gap-3">
            {actualByDay.length > 0 ? (
              <ActualActivityTable rows={actualByDay} />
            ) : (
              <Text variant="muted">{t('workouts.plan_vs_actual_no_actual')}</Text>
            )}
          </CardContent>
        </Card>
      </View>
    </Screen>
  );
}
