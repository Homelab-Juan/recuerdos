import { t } from '@/i18n';
import { usePlanVsActualHeatmap } from '@/domains/workouts/hooks';
import { Screen } from '@/shared/ui/layout';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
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

  const { months, plannedDays, actualDays, bothDays, actualByDay } = data;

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
            <PlanVsActualHeatmap months={months} />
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
