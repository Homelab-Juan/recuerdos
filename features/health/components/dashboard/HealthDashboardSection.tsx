import { t } from '@/src/i18n';
import { Badge, Body, Caption, Card, ChartCard, Section, StatCard, TitleL } from '@/ui/components';
import { Grid, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import { Pencil } from 'lucide-react-native';
import React from 'react';
import { Pressable, Pressable as RNPressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

type WeightTrendRange = 'all' | 'last_month';

type DashboardData = {
  currentWeight?: number;
  currentSteps?: number;
  todaySteps: number;
  monthlyGoalDailySteps?: number;
  currentAverageDailySteps?: number;
  totalStepsSoFar: number;
  targetTotalSteps?: number;
  remainingSteps?: number;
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
  onPressEditSetup: () => void;
  onPressEditStepsGoal: () => void;
  showInjectionFeatures?: boolean;
  optionLabel: (domain: 'medication' | 'injection_sites', value: string) => string;
  onPressOpenHistory: () => void;
  quickActions?: React.ReactNode;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatInt(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return t('common.value_not_available');
  return new Intl.NumberFormat().format(Math.round(value));
}

function WeightTrendBars({ points }: { points: { dayKey: string; weight: number }[] }) {
  const { colors } = useTheme();
  const visiblePoints = points.slice(Math.max(0, points.length - 6));
  const [chartWidth, setChartWidth] = React.useState(0);

  const values = visiblePoints.map((item) => item.weight);
  const minRaw = values.length > 0 ? Math.min(...values) : 0;
  const maxRaw = values.length > 0 ? Math.max(...values) : 1;
  const yMin = Math.floor(minRaw);
  const yMax = Math.ceil(maxRaw + 1);
  const yRange = Math.max(1, yMax - yMin);

  const chartHeight = 120;
  const leftAxisWidth = 52;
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

  return (
    <Stack space={12}>
      <View className="flex-row" onLayout={(event) => setChartWidth(event.nativeEvent.layout.width - leftAxisWidth)}>
        <View style={{ width: leftAxisWidth, height: chartHeight }} className="justify-between pr-2">
          {tickValues.map((tick) => (
            <Caption key={String(tick)} color="subtext" align="right">
              {Math.round(tick)} {t('common.unit_kg')}
            </Caption>
          ))}
        </View>

        <View style={{ flex: 1, height: chartHeight }}>
          {chartWidth > 0 ? (
            <Svg width="100%" height="100%" viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
              <Line x1={0} y1={chartHeight} x2={chartWidth} y2={chartHeight} stroke={colors.border} strokeWidth={1} />

              {areaPath ? <Path d={areaPath} fill={colors.primarySoft} opacity={0.55} /> : null}
              {linePath ? <Path d={linePath} stroke="#5BB8AD" strokeWidth={3} fill="none" /> : null}

              {pointCoords.map((pt) => (
                <Circle key={pt.dayKey} cx={pt.x} cy={pt.y} r={5.5} fill={colors.card} stroke="#5BB8AD" strokeWidth={3} />
              ))}
            </Svg>
          ) : null}
        </View>
      </View>

      <View className="flex-row">
        <View style={{ width: leftAxisWidth }} />
        <View className="flex-row justify-between" style={{ flex: 1, minHeight: bottomLabelsHeight }}>
          {visiblePoints.map((entry) => (
            <Caption key={`${entry.dayKey}_x`} color="subtext">
              {entry.dayKey.slice(5)}
            </Caption>
          ))}
        </View>
      </View>
    </Stack>
  );
}

export function HealthDashboardSection({
  dashboard,
  onPressEditSetup,
  onPressEditStepsGoal,
  showInjectionFeatures = true,
  optionLabel,
  onPressOpenHistory,
  quickActions,
}: HealthDashboardSectionProps) {
  const { colors, tokens } = useTheme();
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

    const latestDayKey = dashboard.weightHistory[dashboard.weightHistory.length - 1].dayKey;
    const latestDate = dayKeyToDate(latestDayKey);
    const startDate = new Date(latestDate);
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

  return (
    <Stack space={16}>
      <Card style={{ backgroundColor: V.creamLight, borderColor: V.gold }}>
        <Stack space={12}>
          <View className="flex-row items-start justify-between gap-2">
            <View className="flex-1 gap-1">
              <View className="flex-row items-center gap-2">
                <Caption color="subtext">{t('common.day_today')}</Caption>
                {weightDeltaLabel ? (
                  <Caption color={weightDeltaDirection === 'down' ? 'success' : 'danger'}>
                    {weightDeltaLabel}
                  </Caption>
                ) : null}
              </View>
              <TitleL>
                {dashboard.currentWeight?.toFixed(1) ?? t('common.value_not_available')}
                {t('common.unit_kg')}
              </TitleL>
            </View>
            <Stack space={4} className="ml-auto items-end">
              <RNPressable onPress={onPressEditSetup} style={hdStyles.actionBtn}>
                <View pointerEvents="none" style={hdStyles.actionBtnMid} />
                <View pointerEvents="none" style={hdStyles.actionBtnInner} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={hdStyles.actionBtnLabel}>{t('health.edit_setup')}</Text>
                  <Pencil size={14} color={V.text} />
                </View>
              </RNPressable>
            </Stack>
          </View>

          <View className="flex-row items-center justify-between">
            <Body color="subtext">{t('health.progress')}</Body>
            <Body color="subtext">{progressPctLabel}</Body>
          </View>

          <View
            style={{
              height: 14,
              borderRadius: tokens.radius.xl,
              backgroundColor: colors.card,
              overflow: 'hidden',
            }}
          >
            <View style={{ height: '100%', width: `${progressPct}%`, backgroundColor: '#B9E3DD' }} />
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

      {quickActions}

      <Section title={t('health.progress_title')}>
        <Grid>
          <StatCard
            label={t('health.goal_weight')}
            value={`${dashboard.goalWeight?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
            fixedHeight={progressCardsHeight}
            onMeasureHeight={handleProgressCardMeasure}
            contentAlign="center"
            cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
          />
          <StatCard
            label={t('health.difference_from_goal')}
            value={`${dashboard.differenceFromGoal?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
            progress={progressPct}
            progressColor="#B9E3DD"
            fixedHeight={progressCardsHeight}
            onMeasureHeight={handleProgressCardMeasure}
            contentAlign="center"
            cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
          />
          {showInjectionFeatures ? (
            <StatCard
              label={t('health.next_injection')}
              value={nextInjectionLabel}
              hint={optionLabel('medication', dashboard.medication)}
              fixedHeight={progressCardsHeight}
              onMeasureHeight={handleProgressCardMeasure}
              contentAlign="center"
              cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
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
            cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
          />
        </Grid>
      </Section>

      <Section title={t('health.steps_module_title')}>
        <Card>
          <Stack space={16}>
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1 gap-1">
                <Caption color="subtext">{t('common.day_today')}</Caption>
                <TitleL>{formatInt(dashboard.todaySteps)}</TitleL>
                <Caption color="subtext">{t('health.steps_unit_label')}</Caption>
              </View>
              <Badge
                label={`${t('health.remaining_days')}: ${formatInt(dashboard.remainingDays)}`}
                tone="neutral"
              />
            </View>

            <Grid>
              <StatCard
                label={t('health.current_avg_daily_steps')}
                value={formatInt(dashboard.currentAverageDailySteps)}
                cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
              />
              <StatCard
                label={t('health.monthly_daily_goal')}
                value={formatInt(dashboard.monthlyGoalDailySteps)}
                onPress={onPressEditStepsGoal}
                cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
              />
              <StatCard
                label={t('health.required_daily_steps')}
                value={formatInt(dashboard.requiredDailySteps)}
                cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
              />
              <StatCard
                label={t('health.remaining_steps')}
                value={formatInt(dashboard.remainingSteps)}
                cardStyle={{ borderColor: V.gold, backgroundColor: V.creamLight }}
              />
            </Grid>

          </Stack>
        </Card>
      </Section>

      <ChartCard title={t('health.weight_trend')}>
        <Stack space={8}>
          <WeightTrendBars points={filteredWeightHistory} />
          <View className="flex-row items-center justify-center gap-2">
            <Pressable
              onPress={() => setWeightTrendRange('all')}
              className="min-h-8 px-3 items-center justify-center"
              style={{
                borderRadius: tokens.radius.md,
                borderWidth: 1.5,
                borderColor: weightTrendRange === 'all' ? '#a8d5cf' : colors.border,
                backgroundColor: weightTrendRange === 'all' ? '#E0F2F1' : colors.primarySoft,
              }}
            >
              <Caption color={weightTrendRange === 'all' ? 'text' : 'subtext'}>
                {t('health.range_all')}
              </Caption>
            </Pressable>
            <Pressable
              onPress={() => setWeightTrendRange('last_month')}
              className="min-h-8 px-3 items-center justify-center"
              style={{
                borderRadius: tokens.radius.md,
                borderWidth: 1.5,
                borderColor: weightTrendRange === 'last_month' ? '#a8d5cf' : colors.border,
                backgroundColor: weightTrendRange === 'last_month' ? '#E0F2F1' : colors.primarySoft,
              }}
            >
              <Caption color={weightTrendRange === 'last_month' ? 'text' : 'subtext'}>
                {t('health.range_last_month')}
              </Caption>
            </Pressable>
          </View>
        </Stack>
      </ChartCard>

      <Section title={t('health.history_title')}>
        <Card>
          <Card.Content>
            <View className="gap-3">
              <Body color="subtext">{t('health.history_open_prompt')}</Body>
              <RNPressable onPress={onPressOpenHistory} style={[hdStyles.actionBtn, { alignSelf: 'flex-start' }]}>
                <View pointerEvents="none" style={hdStyles.actionBtnMid} />
                <View pointerEvents="none" style={hdStyles.actionBtnInner} />
                <Text style={hdStyles.actionBtnLabel}>{t('health.open_history')}</Text>
              </RNPressable>
            </View>
          </Card.Content>
        </Card>
      </Section>
    </Stack>
  );
}

const hdStyles = StyleSheet.create({
  actionBtn: {
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 10,
    backgroundColor: '#E0F2F1',
    position: 'relative',
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnMid: {
    position: 'absolute',
    top: 2, right: 2, bottom: 2, left: 2,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.12)',
    borderRadius: 8,
  },
  actionBtnInner: {
    position: 'absolute',
    top: 4, right: 4, bottom: 4, left: 4,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.07)',
    borderRadius: 6,
  },
  actionBtnLabel: {
    color: V.text,
    fontFamily: 'Georgia',
    fontWeight: '600',
    fontSize: 14,
  },
});
