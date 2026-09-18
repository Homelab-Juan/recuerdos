import { t } from '@/i18n';
import type { TrackerType } from '@/lib/types/health';
import { useHealthTrends } from '@/domains/health/hooks';
import { optionLabel } from '@/domains/health/healthFormatting';
import type { InjectionEntry, MeasurementSeries, TrendPoint } from '@/domains/health/trends';
import { useWideLayout } from '@/shared/hooks';
import { Chip } from '@/shared/ui/components/Chip';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
import { useState } from 'react';
import { View } from 'react-native';

import { TrendChart } from './TrendChart';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Text } from './ui/text';

const MEASUREMENT_FIELD_LABELS: Record<string, string> = {
  body_fat: 'health.trends_field_body_fat',
  waist: 'health.trends_field_waist',
  hips: 'health.trends_field_hips',
  chest: 'health.trends_field_chest',
  arms: 'health.trends_field_arms',
  thighs: 'health.trends_field_thighs',
  calves: 'health.trends_field_calves',
  neck: 'health.trends_field_neck',
  'blood_pressure.systolic': 'health.blood_pressure_systolic',
  'blood_pressure.diastolic': 'health.blood_pressure_diastolic',
  'glucose.value': 'health.blood_glucose_value',
  'glucose.glucose': 'health.blood_glucose_value',
  'blood_glucose.value': 'health.blood_glucose_value',
  'blood_glucose.glucose': 'health.blood_glucose_value',
};

function fieldLabel(field: string): string {
  const key = MEASUREMENT_FIELD_LABELS[field];
  return key ? t(key) : field;
}

function unitLabel(unit: string): string {
  switch (unit) {
    case '%':
      return t('health.trends_unit_percent');
    case 'cm':
      return t('health.trends_unit_cm');
    case 'mmHg':
      return t('common.unit_mmhg');
    case 'mg/dL':
      return t('common.unit_mgdl');
    default:
      return unit;
  }
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function formatMetric(value: number): string {
  return numberFormat.format(value);
}

function dayLabel(dayKey: string): string {
  return dayKey.length >= 10 ? `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}` : dayKey;
}

function chartSummary(name: string, points: TrendPoint[], unit: string): string {
  const values = points.map((point) => point.value);
  return t('health.trends_chart_summary', {
    name,
    count: points.length,
    min: formatMetric(Math.min(...values)),
    max: formatMetric(Math.max(...values)),
    unit,
    from: dayLabel(points[0].dayKey),
    to: dayLabel(points[points.length - 1].dayKey),
  });
}

function EmptyState({ name, configured }: { name: string; configured: boolean }) {
  return (
    <Text variant="muted">
      {configured ? t('health.trends_empty_named', { name }) : t('health.trends_not_configured')}
    </Text>
  );
}

type NumericSectionProps = {
  type: TrackerType;
  title: string;
  unit: string;
  points: TrendPoint[];
  color: string;
  configured: boolean;
};

function NumericSection({ title, unit, points, color, configured }: NumericSectionProps) {
  return (
    <View className="gap-3">
      <Text variant="h2" className="text-left">
        {title}
      </Text>
      <Card>
        <CardContent>
          {points.length > 0 ? (
            <TrendChart
              points={points}
              color={color}
              unit={unit}
              formatValue={formatMetric}
              label={chartSummary(title, points, unit)}
            />
          ) : (
            <EmptyState name={title} configured={configured} />
          )}
        </CardContent>
      </Card>
    </View>
  );
}

function MeasurementCard({ series }: { series: MeasurementSeries }) {
  const { colors } = useTheme();
  const name = fieldLabel(series.field);
  const unit = unitLabel(series.unit);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <Text variant="muted">{t('health.trends_count', { count: series.points.length })}</Text>
      </CardHeader>
      <CardContent>
        <TrendChart
          points={series.points}
          color={colors.primary}
          unit={unit}
          formatValue={formatMetric}
          label={chartSummary(name, series.points, unit)}
        />
      </CardContent>
    </Card>
  );
}

function InjectionsTable({ injections }: { injections: InjectionEntry[] }) {
  const rows = [...injections].sort((a, b) => b.occurredAt - a.occurredAt);

  return (
    <View
      role="table"
      aria-label={t('health.trends_injections_table_label')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.trends_column_date')}</Text>
          </View>
          <View role="columnheader" className="min-w-[150px] flex-[1.6] px-3 py-2">
            <Text variant="small">{t('health.trends_column_medication')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.trends_column_dose')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.trends_column_site')}</Text>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((injection) => (
          <View key={injection.id} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Text variant="small">{formatDisplayDate(injection.dayKey)}</Text>
            </View>
            <View role="cell" className="min-w-[150px] flex-[1.6] px-3 py-2">
              <Text variant="small">{injection.medication ? optionLabel('medication', injection.medication) : t('common.value_not_available')}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">
                {formatMetric(injection.doseMg)} {t('common.unit_mg')}
              </Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{injection.site ? optionLabel('injection_sites', injection.site) : t('common.value_not_available')}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function HealthTrendsView() {
  const { colors } = useTheme();
  const result = useHealthTrends();
  const trends = result.data?.trends;
  const configured = new Set<TrackerType>(result.data?.trackerTypes ?? []);

  // Plan 01-health.md §2.4: mobile shows one tracker chart at a time
  // behind the chip selector; desktop renders the 3 chart cards in a row.
  // Measurements and injections render in full below on both.
  const wide = useWideLayout();
  const [activeNumeric, setActiveNumeric] = useState<TrackerType>('steps');

  const numericSections: NumericSectionProps[] = [
    {
      type: 'steps',
      title: t('health.trends_tracker_steps'),
      unit: t('health.steps_unit_label'),
      points: trends?.steps ?? [],
      color: colors.primary,
      configured: configured.has('steps'),
    },
    {
      type: 'weight',
      title: t('health.trends_tracker_weight'),
      unit: t('common.unit_kg'),
      points: trends?.weight ?? [],
      color: colors.success,
      configured: configured.has('weight'),
    },
    {
      type: 'calories',
      title: t('health.trends_tracker_calories'),
      unit: t('health.calories_unit_label'),
      points: trends?.calories ?? [],
      color: colors.accent,
      configured: configured.has('calories'),
    },
  ];

  const measurements = trends?.measurements ?? [];
  const injections = trends?.injections ?? [];

  const activeSection = numericSections.find((section) => section.type === activeNumeric) ?? numericSections[0];

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('health.trends_title')}
        </Text>
        <Text variant="muted">{t('health.trends_subtitle')}</Text>
        <Text variant="muted">{t('health.trends_caveat')}</Text>
      </View>

      {wide ? (
        <View className="flex-row flex-wrap gap-4">
          {numericSections.map((section) => (
            <View key={section.type} className="min-w-[320px] flex-1">
              <NumericSection {...section} />
            </View>
          ))}
        </View>
      ) : (
        <View className="gap-3">
          <View role="group" aria-label={t('health.trends_tracker_selector')} className="flex-row flex-wrap gap-2">
            {numericSections.map((section) => (
              <Chip
                key={section.type}
                selected={activeNumeric === section.type}
                onPress={() => setActiveNumeric(section.type)}
              >
                {section.title}
              </Chip>
            ))}
          </View>
          <NumericSection {...activeSection} />
        </View>
      )}

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('health.trends_tracker_measurements')}
        </Text>
        {measurements.length > 0 ? (
          <View className="flex-row flex-wrap gap-4">
            {measurements.map((series) => (
              <View key={series.field} className="min-w-[320px] flex-1">
                <MeasurementCard series={series} />
              </View>
            ))}
          </View>
        ) : (
          <Card>
            <CardContent>
              <EmptyState
                name={t('health.trends_tracker_measurements')}
                configured={configured.has('measurement')}
              />
            </CardContent>
          </Card>
        )}
      </View>

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('health.trends_tracker_medication')}
        </Text>
        <Card>
          <CardContent>
            {injections.length > 0 ? (
              <InjectionsTable injections={injections} />
            ) : (
              <EmptyState
                name={t('health.trends_tracker_medication')}
                configured={configured.has('medication')}
              />
            )}
          </CardContent>
        </Card>
      </View>
    </Screen>
  );
}
