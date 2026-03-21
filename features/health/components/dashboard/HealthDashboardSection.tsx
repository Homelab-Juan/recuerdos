import { HealthActivityTimelineCard } from '@/features/health/components/dashboard/HealthActivityTimelineCard';
import { t } from '@/src/i18n';
import { Badge, Body, Button, Caption, Card, ChartCard, Section, StatCard, TitleL } from '@/ui/components';
import { Grid, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { TextInput, View } from 'react-native';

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
  latestEntries: { label: string }[];
  latestInjection?: { data?: unknown } | null;
};

type HealthDashboardSectionProps = {
  dashboard: DashboardData;
  onPressEditSetup: () => void;
  onSaveMonthlyStepsGoal: (dailyGoalSteps: number) => void;
  savingStepsGoal?: boolean;
  showInjectionFeatures?: boolean;
  optionLabel: (domain: 'medication' | 'injection_sites', value: string) => string;
  quickActions?: React.ReactNode;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatInt(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return t('common.value_not_available');
  return new Intl.NumberFormat().format(Math.round(value));
}

function WeightTrendBars({ points, goalWeight }: { points: { dayKey: string; weight: number }[]; goalWeight?: number }) {
  const { colors, tokens } = useTheme();
  const visiblePoints = points.slice(Math.max(0, points.length - 8));
  const maxWeight = Math.max(...visiblePoints.map((item) => item.weight), goalWeight ?? 0, 1);

  if (visiblePoints.length === 0) {
    return <Body color="subtext">{t('health.no_weight_data')}</Body>;
  }

  return (
    <Stack space={12}>
      <View className="flex-row items-end gap-2">
        {visiblePoints.map((entry) => {
          const height = Math.max(14, (entry.weight / maxWeight) * 92);
          return (
            <View key={entry.dayKey} className="flex-1 items-center gap-2">
              <View
                className="w-full overflow-hidden"
                style={{
                  height: 96,
                  borderRadius: tokens.radius.md,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.primarySoft,
                  justifyContent: 'flex-end',
                }}
              >
                <View style={{ height, backgroundColor: colors.primary }} />
              </View>
              <Caption color="subtext">{entry.dayKey.slice(5)}</Caption>
            </View>
          );
        })}
      </View>
      {goalWeight !== undefined ? (
        <Caption color="subtext">{t('health.goal_short')}: {goalWeight.toFixed(1)} {t('common.unit_kg')}</Caption>
      ) : null}
    </Stack>
  );
}

export function HealthDashboardSection({
  dashboard,
  onPressEditSetup,
  onSaveMonthlyStepsGoal,
  savingStepsGoal,
  showInjectionFeatures = true,
  optionLabel,
  quickActions,
}: HealthDashboardSectionProps) {
  const { colors, tokens } = useTheme();
  const progressPct = clamp(dashboard.progressPct ?? 0, 0, 100);
  const [stepsGoalInput, setStepsGoalInput] = React.useState(
    dashboard.monthlyGoalDailySteps ? String(Math.round(dashboard.monthlyGoalDailySteps)) : '',
  );
  const nextInjectionLabel = dashboard.nextInjectionInDays !== undefined
    ? `${dashboard.nextInjectionInDays} ${t('health.days')}`
    : t('common.value_not_available');

  React.useEffect(() => {
    const next = dashboard.monthlyGoalDailySteps ? String(Math.round(dashboard.monthlyGoalDailySteps)) : '';
    setStepsGoalInput(next);
  }, [dashboard.monthlyGoalDailySteps]);

  const handleSaveStepsGoal = () => {
    const parsed = Number.parseInt(stepsGoalInput.trim(), 10);
    if (Number.isNaN(parsed) || parsed <= 0) return;
    onSaveMonthlyStepsGoal(parsed);
  };

  const activityItems = (dashboard.latestEntries ?? []).map((entry, index) => ({
    eventId: `${index}`,
    dayKey: '',
    occurredAt: Date.now() - index * 3600000,
    trackerType: 'health',
    entryType: 'health',
    data: { note: entry.label },
  }));

  return (
    <Stack space={16}>
      <Card style={{ backgroundColor: colors.primarySoft, borderColor: colors.border }}>
        <Stack space={16}>
          <View className="flex-row items-start justify-between gap-3">
            <View className="flex-1 gap-1">
              <Caption color="subtext">{t('common.day_today')}</Caption>
              <TitleL>
                {dashboard.currentWeight?.toFixed(1) ?? t('common.value_not_available')}
                {t('common.unit_kg')}
              </TitleL>
              <Body color="subtext">{t('health.medication')}: {optionLabel('medication', dashboard.medication)}</Body>
            </View>
            <Button label={t('health.edit_setup')} variant="secondary" fullWidth={false} onPress={onPressEditSetup} />
          </View>

          <View className="flex-row items-center justify-between gap-3">
            <Badge label={`${t('health.progress')}: ${Math.round(progressPct)}%`} tone="success" />
            {showInjectionFeatures ? (
              <Caption color="subtext">{t('health.next_injection')}: {nextInjectionLabel}</Caption>
            ) : null}
          </View>

          <View
            style={{
              height: 14,
              borderRadius: tokens.radius.xl,
              backgroundColor: colors.card,
              overflow: 'hidden',
            }}
          >
            <View style={{ height: '100%', width: `${progressPct}%`, backgroundColor: colors.success }} />
          </View>
        </Stack>
      </Card>

      <Section title={t('health.progress_title')}>
        <Grid>
          <StatCard
            label={t('health.goal_weight')}
            value={`${dashboard.goalWeight?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
          />
          <StatCard
            label={t('health.difference_from_goal')}
            value={`${dashboard.differenceFromGoal?.toFixed(1) ?? t('common.value_not_available')} ${t('common.unit_kg')}`}
            progress={progressPct}
          />
          {showInjectionFeatures ? (
            <StatCard
              label={t('health.next_injection')}
              value={nextInjectionLabel}
              hint={optionLabel('medication', dashboard.medication)}
            />
          ) : null}
          <StatCard
            label={t('health.estimated_goal_date')}
            value={dashboard.estimatedGoalDayKey ?? t('common.value_not_available')}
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
              />
              <StatCard
                label={t('health.monthly_daily_goal')}
                value={formatInt(dashboard.monthlyGoalDailySteps)}
              />
              <StatCard
                label={t('health.required_daily_steps')}
                value={formatInt(dashboard.requiredDailySteps)}
              />
              <StatCard
                label={t('health.remaining_steps')}
                value={formatInt(dashboard.remainingSteps)}
              />
            </Grid>

            <Body color="subtext">
              {t('health.steps_answer_prefix')} {formatInt(dashboard.requiredDailySteps)} {t('health.steps_unit_suffix')}
            </Body>

            <View className="flex-row items-end gap-2">
              <View style={{ flex: 1, gap: 6 }}>
                <Caption color="subtext">{t('health.set_monthly_goal')}</Caption>
                <TextInput
                  value={stepsGoalInput}
                  onChangeText={setStepsGoalInput}
                  keyboardType="number-pad"
                  placeholder="9000"
                  style={{
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: tokens.radius.md,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.text,
                    backgroundColor: colors.card,
                  }}
                />
              </View>
              <Button
                label={savingStepsGoal ? t('common.loading') : t('common.save')}
                fullWidth={false}
                onPress={handleSaveStepsGoal}
              />
            </View>
          </Stack>
        </Card>
      </Section>

      {quickActions}

      <ChartCard title={t('health.weight_trend')} subtitle={t('health.latest_entry')}>
        <WeightTrendBars points={dashboard.weightHistory} goalWeight={dashboard.goalWeight} />
      </ChartCard>

      <HealthActivityTimelineCard
        items={activityItems}
        optionLabel={(domain, value) => optionLabel(domain as 'medication' | 'injection_sites', value)}
      />
    </Stack>
  );
}
