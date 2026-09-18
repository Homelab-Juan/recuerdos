import { t } from '@/i18n';
import { useExerciseProgress } from '@/domains/workouts/hooks';
import type { WorkoutSeries, WorkoutSeriesPoint } from '@/domains/workouts/series';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Chip } from '@/shared/ui/components/Chip';
import { ScrollableNav } from '@/shared/ui/components/ScrollableNav';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SeriesChart } from './SeriesChart';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Separator } from './ui/separator';
import { Text } from './ui/text';

const HR_UNIT = 'lpm';
const ENERGY_UNIT = 'kJ';

function formatInt(value: number): string {
  return new Intl.NumberFormat().format(Math.round(value));
}

function seriesBounds(points: WorkoutSeriesPoint[]): { min: number; max: number } | null {
  if (points.length === 0) return null;
  const values = points.map((point) => point.value);
  return { min: Math.min(...values), max: Math.max(...values) };
}

function formatHr(value?: number): string {
  return value === undefined ? t('common.value_not_available') : formatInt(value);
}

function formatEnergy(value?: number): string {
  return value === undefined ? t('common.value_not_available') : formatInt(value);
}

const COLUMNS = [
  { key: 'type', labelKey: 'workouts.timeseries_column_type', header: true },
  { key: 'date', labelKey: 'workouts.timeseries_column_date', header: false },
  { key: 'avgHr', labelKey: 'workouts.timeseries_column_avg_hr', header: false },
  { key: 'maxHr', labelKey: 'workouts.timeseries_column_max_hr', header: false },
  { key: 'energy', labelKey: 'workouts.timeseries_column_energy', header: false },
  { key: 'hrSamples', labelKey: 'workouts.timeseries_column_hr_samples', header: false },
  { key: 'energySamples', labelKey: 'workouts.timeseries_column_energy_samples', header: false },
] as const;

function ComparisonTable({ series }: { series: WorkoutSeries[] }) {
  const rows = [...series].sort((a, b) =>
    a.name === b.name ? b.startedAt - a.startedAt : a.name.localeCompare(b.name),
  );

  return (
    <View
      role="table"
      aria-label={t('workouts.timeseries_table_label')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          {COLUMNS.map((column) => (
            <View
              key={column.key}
              role="columnheader"
              className={`flex-1 px-3 py-2 ${column.header ? 'min-w-[150px] flex-[1.6]' : ''}`}
            >
              <Text variant="small">{t(column.labelKey)}</Text>
            </View>
          ))}
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((workout) => (
          <View
            key={workout.id}
            role="row"
            className="border-border border-t flex-row"
          >
            <View role="rowheader" className="min-w-[150px] flex-[1.6] px-3 py-2">
              <Text variant="small">{workout.name}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatDisplayDate(workout.dayKey)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatHr(workout.avgHeartRate)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatHr(workout.maxHeartRate)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatEnergy(workout.activeEnergyKJ)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatInt(workout.heartRate.length)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatInt(workout.activeEnergy.length)}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function WorkoutCard({ series }: { series: WorkoutSeries }) {
  const { colors } = useTheme();
  const hrBounds = seriesBounds(series.heartRate);
  const energyBounds = seriesBounds(series.activeEnergy);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{series.name}</CardTitle>
        <Text variant="muted">
          {formatDisplayDate(series.dayKey)} ·{' '}
          {t('workouts.timeseries_minutes', {
            count: Math.max(1, Math.round(series.durationSeconds / 60)),
          })}
        </Text>
      </CardHeader>
      <CardContent className="gap-6">
        <View className="flex-row flex-wrap gap-x-6 gap-y-1">
          <Text variant="muted">
            {t('workouts.timeseries_avg_hr')}: {formatHr(series.avgHeartRate)}
          </Text>
          <Text variant="muted">
            {t('workouts.timeseries_max_hr')}: {formatHr(series.maxHeartRate)}
          </Text>
          <Text variant="muted">
            {t('workouts.timeseries_energy')}: {formatEnergy(series.activeEnergyKJ)} {ENERGY_UNIT}
          </Text>
        </View>

        <View className="gap-2">
          <Text variant="h4">{t('workouts.timeseries_hr_title')}</Text>
          {series.heartRate.length > 0 && hrBounds ? (
            <SeriesChart
              points={series.heartRate}
              color={colors.primary}
              unit={HR_UNIT}
              formatValue={formatInt}
              label={t('workouts.timeseries_hr_summary', {
                count: series.heartRate.length,
                min: formatInt(hrBounds.min),
                max: formatInt(hrBounds.max),
              })}
            />
          ) : (
            <Text variant="muted">{t('workouts.timeseries_no_samples')}</Text>
          )}
        </View>

        <Separator />

        <View className="gap-2">
          <Text variant="h4">{t('workouts.timeseries_energy_title')}</Text>
          {series.activeEnergy.length > 0 && energyBounds ? (
            <SeriesChart
              points={series.activeEnergy}
              color={colors.success}
              unit={ENERGY_UNIT}
              formatValue={formatInt}
              label={t('workouts.timeseries_energy_summary', {
                count: series.activeEnergy.length,
                min: formatInt(energyBounds.min),
                max: formatInt(energyBounds.max),
              })}
            />
          ) : (
            <Text variant="muted">{t('workouts.timeseries_no_samples')}</Text>
          )}
        </View>
      </CardContent>
    </Card>
  );
}

export function WorkoutTimeSeriesView() {
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isMobile = !wide || singleColumn;
  const { colors } = useTheme();
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null);
  const { series: allSeries } = useExerciseProgress();
  const latestId = useMemo(() => [...allSeries].sort((a, b) => b.startedAt - a.startedAt)[0]?.id, [allSeries]);
  const effectiveId = selectedExerciseId ?? latestId;
  const { series } = useExerciseProgress(100, effectiveId);
  const renditionOrder = [...series].sort((a, b) => b.startedAt - a.startedAt);

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('workouts.timeseries_title')}
        </Text>
        <Text variant="muted">{t('workouts.timeseries_subtitle')}</Text>
        <Text variant="muted">{t('workouts.timeseries_caveat')}</Text>
      </View>

      {series.length === 0 ? <Text variant="muted">{t('workouts.timeseries_empty')}</Text> : null}

      {series.length > 0 ? (
        isMobile ? (
          <>
            {allSeries.length > 0 ? (
              <View className="gap-2">
                <Text variant="h2">{t('workouts.timeseries_select_workout')}</Text>
                <ScrollableNav contentStyle={selectorStyles.contentRow} fadeColor={colors.background}>
                  {allSeries.map((workout) => (
                    <Chip
                      key={workout.id}
                      selected={workout.id === effectiveId}
                      onPress={() => setSelectedExerciseId(workout.id)}
                      accessibilityLabel={workout.name}
                    >
                      {workout.name}
                    </Chip>
                  ))}
                </ScrollableNav>
              </View>
            ) : null}

            <View className="gap-4">
              {renditionOrder.map((workout) => (
                <WorkoutCard key={workout.id} series={workout} />
              ))}
            </View>
          </>
        ) : (
          <>
            <View className="gap-2">
              <Text variant="h2">{t('workouts.timeseries_comparison_title')}</Text>
              <ComparisonTable series={series} />
            </View>

            <View className="flex-row flex-wrap gap-4">
              {renditionOrder.map((workout) => (
                <View key={workout.id} className="min-w-[360px] flex-1">
                  <WorkoutCard series={workout} />
                </View>
              ))}
            </View>
          </>
        )
      ) : null}
    </Screen>
  );
}

const selectorStyles = StyleSheet.create({
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
});
