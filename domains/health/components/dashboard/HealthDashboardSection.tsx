import { t } from '@/i18n';
import { Badge, Body, Button, Caption, Card, ChartCard, Section, StatCard, ThemedCard, TitleL, TitleM } from '@/shared/ui/components';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Grid, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/shared/utils/dateUtils';
import { Pencil } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

class SafeChart extends React.Component<{ children: React.ReactNode }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

type WeightTrendRange = 'all' | 'last_month';

const wsStyles = StyleSheet.create({
  statsCardContent: {
    width: '100%',
    padding: 10,
    marginBottom: 10,
  },
});

type DashboardData = {
  currentWeight?: number;
  currentSteps?: number;
  dailyGoalCalories?: number;
  todaySteps: number;
  todayCalories: number;
  monthlyGoalDailySteps?: number;
  weeklyGoalCalories?: number;
  currentAverageDailySteps?: number;
  totalStepsSoFar: number;
  targetTotalSteps?: number;
  remainingSteps?: number;
  remainingCaloriesToday?: number;
  remainingCaloriesWeek?: number;
  remainingWeekDays?: number;
  remainingDays?: number;
  requiredDailySteps?: number;
  daysInMonth?: number;
  daysPassed?: number;
  goalWeight?: number;
  nextInjectionInDays?: number;
  medication: string;
  differenceFromGoal?: number;
  progressPct?: number;
  estimatedGoalDayKey?: string;
  weightHistory: { dayKey: string; weight: number }[];
  latestInjection?: { data?: unknown } | null;
};

type HealthDashboardSectionProps = {
  dashboard: DashboardData;
  onPressOpenSettings: () => void;
  showInjectionFeatures?: boolean;
  optionLabel: (domain: 'medication' | 'injection_sites', value: string) => string;
  /** DA2 (proposal §6.15): mobile summary rendition. */
  summary?: boolean;
  /** Daily steps goal (setup value) for the summary steps line. */
  dailyStepsGoal?: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatInt(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return t('common.value_not_available');
  return new Intl.NumberFormat().format(Math.round(value));
}

function WeightTrendBars({ points, maxVisiblePoints = 8 }: { points: { dayKey: string; weight: number }[]; maxVisiblePoints?: number }) {
  // useTheme remainder: SVG `stroke`/`fill` props take JS color strings; chart
  // fills are the success/successSoft data remainder (task 04 pattern).
  const { colors } = useTheme();

  // FIX 1: deduplicar por dayKey antes de slicear
  const visiblePoints = points
    .filter((item, idx, arr) => arr.findIndex((p) => p.dayKey === item.dayKey) === idx)
    .slice(Math.max(0, points.length - maxVisiblePoints));

  const [chartWidth, setChartWidth] = React.useState(0);

  const values = visiblePoints.map((item) => item.weight);
  const minRaw = values.length > 0 ? Math.min(...values) : 0;
  const maxRaw = values.length > 0 ? Math.max(...values) : 1;
  const yMin = Math.floor(minRaw);
  const yMax = Math.ceil(maxRaw + 1);
  const yRange = Math.max(1, yMax - yMin);

  const chartHeight = 120;
  const leftAxisWidth = 64;
  const bottomLabelsHeight = 30;
  const tickValues = Array.from({ length: 5 }, (_, idx) => yMin + (yRange * (4 - idx)) / 4);

  if (visiblePoints.length === 0) {
    return <Body color="subtext">{t('health.no_weight_data')}</Body>;
  }

  const xForIndex = (idx: number): number => {
    if (visiblePoints.length === 1) return chartWidth / 2;
    return (idx / (visiblePoints.length - 1)) * chartWidth;
  };
  const yForWeight = (weight: number): number => ((yMax - weight) / yRange) * chartHeight;

  const pointCoords = visiblePoints.map((entry, idx) => ({
    x: xForIndex(idx),
    y: yForWeight(entry.weight),
    weight: entry.weight,
    dayKey: entry.dayKey,
  }));

  const linePath = pointCoords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
    .join(' ');
  const areaPath =
    pointCoords.length > 0
      ? `${linePath} L ${pointCoords[pointCoords.length - 1].x} ${chartHeight} L ${pointCoords[0].x} ${chartHeight} Z`
      : '';

  const firstPoint = visiblePoints[0];
  const lastPoint = visiblePoints[visiblePoints.length - 1];
  const chartSummary = t('health.weight_trend_summary', {
    from: `${firstPoint.dayKey.slice(8, 10)}/${firstPoint.dayKey.slice(5, 7)}`,
    to: `${lastPoint.dayKey.slice(8, 10)}/${lastPoint.dayKey.slice(5, 7)}`,
    min: minRaw.toFixed(1),
    max: maxRaw.toFixed(1),
    last: lastPoint.weight.toFixed(1),
    unit: t('common.unit_kg'),
  });

  return (
    <Stack space={12}>
      <View className="flex-row" onLayout={(event) => setChartWidth(event.nativeEvent.layout.width - leftAxisWidth)}>
        <View style={{ width: leftAxisWidth, height: chartHeight }} className="justify-between pr-2">
          {tickValues.map((tick) => (
            <Caption key={String(tick)} color="subtext" align="right" numberOfLines={1} ellipsizeMode="tail" style={{ fontSize: 12 }}>
              {Math.round(tick)} {t('common.unit_kg')}
            </Caption>
          ))}
        </View>

        <View style={{ flex: 1, height: chartHeight }}>
          {chartWidth > 0 && pointCoords.length > 0 ? (
            <SafeChart>
              <Svg
                role="img"
                aria-label={chartSummary}
                width="100%"
                height="100%"
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              >
                <Line x1={0} y1={chartHeight} x2={chartWidth} y2={chartHeight} stroke={colors.border} strokeWidth={1} />

                {areaPath ? <Path d={areaPath} fill={colors.success} opacity={0.18} /> : null}
                {linePath ? <Path d={linePath} stroke={colors.success} strokeWidth={3} fill="none" /> : null}

                {pointCoords.filter((pt) => pt && pt.dayKey).map((pt) => (
                  <Circle key={pt.dayKey} cx={pt.x} cy={pt.y} r={5.5} fill={colors.card} stroke={colors.success} strokeWidth={3} />
                ))}
              </Svg>
            </SafeChart>
          ) : null}
        </View>
      </View>

      <View className="flex-row">
        <View style={{ width: leftAxisWidth }} />
        <View
          className="flex-row justify-between"
          style={{ flex: 1, minHeight: bottomLabelsHeight }}
        >
          {/* FIX 2: sin SafeChart wrapeando el array de Caption */}
          {(() => {
            const maxLabels = 3;
            const count = visiblePoints.length;
            if (count === 0) return null;

            const indices =
              count <= maxLabels
                ? visiblePoints.map((_, i) => i)
                : count === 2
                ? [0, 1]
                : Array.from({ length: maxLabels }, (_, i) =>
                    Math.round((i * (count - 1)) / (maxLabels - 1))
                  );

            return indices
              .map((idx) => visiblePoints[idx])
              .filter((entry): entry is { dayKey: string; weight: number } => !!entry && !!entry.dayKey)
              .map((entry) => {
                const day = entry.dayKey.slice(8, 10);
                const month = entry.dayKey.slice(5, 7);
                return (
                  <Caption
                    key={`${entry.dayKey}_x`}
                    color="subtext"
                    numberOfLines={1}
                    style={{ fontSize: 11 }}
                  >
                    {`${day}/${month}`}
                  </Caption>
                );
              });
          })()}
        </View>
      </View>
    </Stack>
  );
}

export function HealthDashboardSection({
  dashboard,
  onPressOpenSettings,
  showInjectionFeatures = true,
  optionLabel,
  summary = false,
  dailyStepsGoal,
}: HealthDashboardSectionProps) {
  // useTheme remainder: lucide icon `color` and StatCard `progressColor`/
  // `progressBackgroundColor` are JS string props.
  const { colors } = useTheme();
  // DA2 (proposal §6.15): desktop gets the 55/45 two-column rendition;
  // large-font mode keeps the full stacked content at either width.
  const wide = useWideLayout();
  const { singleColumn } = useResponsiveLayout();
  const isDesktop = wide && !singleColumn;
  const progressPct = clamp(dashboard.progressPct ?? 0, 0, 100);
  const progressPctLabel = `${progressPct.toFixed(1)}%`;
  const startWeightCandidates = [...dashboard.weightHistory.map((point) => point.weight), dashboard.currentWeight]
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const startWeight =
    startWeightCandidates.length > 0 ? Math.max(...startWeightCandidates) : undefined;
  const previousWeight = React.useMemo(() => {
    if (dashboard.currentWeight === undefined || dashboard.weightHistory.length === 0) return undefined;
    const latestHistoryWeight = dashboard.weightHistory[dashboard.weightHistory.length - 1].weight;
    const sameAsLatestHistory = Math.abs(latestHistoryWeight - dashboard.currentWeight) < 0.0001;
    if (sameAsLatestHistory) {
      if (dashboard.weightHistory.length < 2) return undefined;
      return dashboard.weightHistory[dashboard.weightHistory.length - 2].weight;
    }
    return latestHistoryWeight;
  }, [dashboard.currentWeight, dashboard.weightHistory]);
  const weightDelta =
    dashboard.currentWeight !== undefined && previousWeight !== undefined
      ? dashboard.currentWeight - previousWeight
      : undefined;
  const hasWeightDelta = weightDelta !== undefined && Math.abs(weightDelta) >= 0.05;
  const weightDeltaDirection = hasWeightDelta && (weightDelta ?? 0) < 0 ? 'down' : 'up';
  const weightDeltaLabel =
    hasWeightDelta && weightDelta !== undefined
      ? `${weightDeltaDirection === 'down' ? '▽' : '△'} ${Math.abs(weightDelta).toFixed(1)}${t('common.unit_kg')}`
      : undefined;
  const [progressCardsHeight, setProgressCardsHeight] = React.useState<number | undefined>(undefined);
  const [weightTrendRange, setWeightTrendRange] = React.useState<WeightTrendRange>('all');
  const nextInjectionLabel = dashboard.nextInjectionInDays !== undefined
    ? `${dashboard.nextInjectionInDays} ${t('health.days')}`
    : t('common.value_not_available');

  const filteredWeightHistory = React.useMemo(() => {
    if (weightTrendRange === 'all') return dashboard.weightHistory;
    if (dashboard.weightHistory.length === 0) return dashboard.weightHistory;

    const todayDate = dayKeyToDate(toDayKey(new Date()));
    const startDate = new Date(todayDate);
    startDate.setDate(startDate.getDate() - 29);
    const startDayKey = toDayKey(startDate);

    return dashboard.weightHistory.filter((point) => point.dayKey >= startDayKey);
  }, [dashboard.weightHistory, weightTrendRange]);

  const handleProgressCardMeasure = React.useCallback((height: number) => {
    if (!Number.isFinite(height) || height <= 0) return;
    setProgressCardsHeight((prev) => {
      if (prev === undefined) return height;
      return height > prev ? height : prev;
    });
  }, []);

  const weightCard = (
    <Card>
      <Stack space={12}>
        <View className="flex-row flex-wrap items-start justify-between gap-3">
          <View className="flex-1 gap-1" style={{ minWidth: '60%' }}>
            <View className="flex-row items-center gap-2">
              <Caption color="subtext">{t('common.day_today')}</Caption>
              {weightDeltaLabel ? (
                <Caption color="success">
                  {weightDeltaLabel}
                </Caption>
              ) : null}
            </View>
            <TitleL
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              style={{ width: '100%' }}
            >
              {dashboard.currentWeight?.toFixed(1) ?? t('common.value_not_available')}
              {t('common.unit_kg')}
            </TitleL>
          </View>
          <Stack space={4} className="ml-auto items-end" style={{ marginLeft: 'auto' }}>
            <Button
              variant="edit"
              fullWidth={false}
              label={t('health.edit_setup')}
              rightIcon={<Pencil size={14} color={colors.text} />}
              onPress={onPressOpenSettings}
            />
          </Stack>
        </View>

        <View className="flex-row items-center justify-between">
          <Body color="subtext">{t('health.progress')}</Body>
          <Body color="subtext">{progressPctLabel}</Body>
        </View>

        <View
          className="bg-success-soft rounded-xl"
          style={{
            height: 14,
            overflow: 'hidden',
          }}
        >
          <View className="bg-success" style={{ height: '100%', width: `${progressPct}%` }} />
        </View>

        <View className="flex-row items-center justify-between">
          <Caption color="subtext">
            {(startWeight !== undefined
              ? `${startWeight.toFixed(1)} ${t('common.unit_kg')}`
              : t('common.value_not_available'))}
          </Caption>
          <Caption color="subtext">
            {(dashboard.goalWeight !== undefined
              ? `${dashboard.goalWeight.toFixed(1)} ${t('common.unit_kg')}`
              : t('common.value_not_available'))}
          </Caption>
        </View>
      </Stack>
    </Card>
  );

  const caloriesCard =
    dashboard.dailyGoalCalories !== undefined ? (
      <ThemedCard>
        <Stack space={12}>
          <View className="flex-row flex-wrap items-center justify-between gap-3">
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, minWidth: '60%', flex: 1 }}>
              <TitleM
                numberOfLines={1}
                adjustsFontSizeToFit={true}
                style={{ fontSize: 30, lineHeight: 36, maxWidth: 120 }}
              >
                {formatInt(dashboard.todayCalories)}
              </TitleM>
              <Caption color="subtext" style={{ fontSize: 17, lineHeight: 22 }}>
                {t('health.calories_unit_label')}
              </Caption>
            </View>
            {dashboard.remainingWeekDays !== undefined ? (
              <View style={{ marginLeft: 'auto' }}>
                <Badge label={`▽ ${formatInt(dashboard.remainingWeekDays)}`} tone="neutral" />
              </View>
            ) : null}
          </View>

          <View className="flex-col gap-2">
            <Card style={wsStyles.statsCardContent}>
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Caption color="subtext" style={{ flexShrink: 1, minWidth: '60%' }}>{t('health.remaining_calories_today')}</Caption>
                <TitleM
                  numberOfLines={1}
                  adjustsFontSizeToFit={true}
                  style={{ marginLeft: 'auto', maxWidth: 120 }}
                >
                  {formatInt(dashboard.remainingCaloriesToday)}
                </TitleM>
              </View>
            </Card>

            <Card style={wsStyles.statsCardContent}>
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Caption color="subtext" style={{ flexShrink: 1, minWidth: '60%' }}>{t('health.remaining_calories_week')}</Caption>
                <TitleM
                  numberOfLines={1}
                  adjustsFontSizeToFit={true}
                  style={{ marginLeft: 'auto', maxWidth: 120 }}
                >
                  {formatInt(dashboard.remainingCaloriesWeek)}
                </TitleM>
              </View>
            </Card>
          </View>
        </Stack>
      </ThemedCard>
    ) : null;

  const progressSection = (
    <Section title={t('health.progress_title')}>
      <Grid>
        <StatCard
          label={t('health.goal_weight')}
          value={`${dashboard.goalWeight?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
          fixedHeight={progressCardsHeight}
          onMeasureHeight={handleProgressCardMeasure}
          contentAlign="center"
        />
        <StatCard
          label={t('health.difference_from_goal')}
          value={`${dashboard.differenceFromGoal?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
          progress={progressPct}
          progressBackgroundColor={colors.accentSoft}
          progressColor={colors.accent}
          fixedHeight={progressCardsHeight}
          onMeasureHeight={handleProgressCardMeasure}
          contentAlign="center"
        />
        {showInjectionFeatures ? (
          <StatCard
            label={t('health.next_injection')}
            value={nextInjectionLabel}
            hint={optionLabel('medication', dashboard.medication)}
            fixedHeight={progressCardsHeight}
            onMeasureHeight={handleProgressCardMeasure}
            contentAlign="center"
          />
        ) : null}
        <StatCard
          label={t('health.estimated_goal_date')}
          value={
            dashboard.estimatedGoalDayKey
              ? formatDisplayDate(dashboard.estimatedGoalDayKey)
              : t('common.value_not_available')
          }
          fixedHeight={progressCardsHeight}
          onMeasureHeight={handleProgressCardMeasure}
          contentAlign="center"
        />
      </Grid>
    </Section>
  );

  const trendCard = (
    <ChartCard title={t('health.weight_trend')}>
      <Stack space={8}>
        <WeightTrendBars points={filteredWeightHistory} maxVisiblePoints={weightTrendRange === 'last_month' ? 31 : 8} />
        <View className="flex-row items-center justify-center gap-2">
          <Button
            label={t('health.range_all')}
            fullWidth={false}
            onPress={() => setWeightTrendRange('all')}
            variant={weightTrendRange === 'all' ? 'edit' : 'secondary'}
            style={{ paddingHorizontal: 12, paddingVertical: 6 }}
          />
          <Button
            label={t('health.range_last_month')}
            fullWidth={false}
            onPress={() => setWeightTrendRange('last_month')}
            variant={weightTrendRange === 'last_month' ? 'edit' : 'secondary'}
            style={{ paddingHorizontal: 12, paddingVertical: 6 }}
          />
        </View>
      </Stack>
    </ChartCard>
  );

  // DA2 (proposal §6.15): the mobile summary keeps only the essentials —
  // weight (value + delta + one trend line), today's steps, next injection.
  // Calories, the progress grid and the full chart stay behind "Ver todo".
  if (summary) {
    return (
      <Stack space={16}>
        <Card>
          <Stack space={8}>
            <View className="flex-row items-center gap-2">
              <Caption color="subtext">{t('common.day_today')}</Caption>
              {weightDeltaLabel ? <Caption color="success">{weightDeltaLabel}</Caption> : null}
            </View>
            <TitleL numberOfLines={1} adjustsFontSizeToFit={true}>
              {dashboard.currentWeight?.toFixed(1) ?? t('common.value_not_available')}
              {t('common.unit_kg')}
            </TitleL>
            <Caption color="subtext">
              {startWeight !== undefined && dashboard.goalWeight !== undefined
                ? `${startWeight.toFixed(1)} → ${dashboard.goalWeight.toFixed(1)} ${t('common.unit_kg')} · ${progressPctLabel}`
                : t('common.value_not_available')}
            </Caption>
          </Stack>
        </Card>
        {dailyStepsGoal !== undefined || dashboard.todaySteps > 0 ? (
          <ThemedCard>
            <Body color="text">
              {t('health.dashboard_steps_line', {
                today: new Intl.NumberFormat().format(dashboard.todaySteps),
                goal:
                  dailyStepsGoal !== undefined
                    ? new Intl.NumberFormat().format(dailyStepsGoal)
                    : t('common.value_not_available'),
              })}
            </Body>
          </ThemedCard>
        ) : null}
        {showInjectionFeatures && dashboard.nextInjectionInDays !== undefined ? (
          <ThemedCard>
            <Body color="text">
              {t('health.dashboard_next_injection_line', {
                days: dashboard.nextInjectionInDays,
                medication: optionLabel('medication', dashboard.medication),
              })}
            </Body>
          </ThemedCard>
        ) : null}
      </Stack>
    );
  }

  if (isDesktop) {
    // DA2 (proposal §6.15): desktop 55/45 two-column split — weight /
    // calories / progress on the left, the weight-trend chart on the right.
    return (
      <View className="flex-row items-stretch gap-4">
        <View style={{ flex: 11, gap: 16 }}>{weightCard}{caloriesCard}{progressSection}</View>
        <View style={{ flex: 9, gap: 16 }}>{trendCard}</View>
      </View>
    );
  }

  return (
    <Stack space={16}>
      {weightCard}
      {caloriesCard}
      {progressSection}
      {trendCard}
    </Stack>
  );
}

