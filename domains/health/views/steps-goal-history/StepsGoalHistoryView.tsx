import { t } from '@/i18n';
import { useStepsGoalHistory } from '@/domains/health/hooks';
import type { GoalChange } from '@/domains/health/stepsGoalHistory';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Screen } from '@/shared/ui/layout';
import { formatDisplayDate, toDayKey } from '@/shared/utils/dateUtils';
import { View } from 'react-native';

import { GoalHistoryChart } from './GoalHistoryChart';
import { Card, CardContent } from './ui/card';
import { Separator } from './ui/separator';
import { Text } from './ui/text';

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function setLabel(change: GoalChange): string {
  return change.updatedAt !== null
    ? formatDisplayDate(toDayKey(new Date(change.updatedAt)))
    : t('common.value_not_available');
}

function GoalChangesTable({ changes }: { changes: GoalChange[] }) {
  return (
    <View
      role="table"
      aria-label={t('health.goal_history_table_label')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.goal_history_column_month')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.goal_history_column_goal')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('health.goal_history_column_set')}</Text>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {changes.map((change) => (
          <View key={change.monthKey} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Text variant="small">{change.monthKey}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{numberFormat.format(change.goal)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{setLabel(change)}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function StepsGoalHistoryView() {
  const result = useStepsGoalHistory();
  const data = result.data;

  // GA1 (proposal §6.17): desktop 60/40 two columns (chart left, taller;
  // goal changes right); mobile stays the compact stacked view — parity,
  // nothing hidden. Hooks stay above the no-tracker early return so the
  // hook order is stable when the tracker appears after load.
  const wide = useWideLayout();
  const { singleColumn } = useResponsiveLayout();
  const isDesktop = wide && !singleColumn;

  if (!data?.hasTracker) {
    return (
      <Screen scrollable contentClassName="gap-6">
        <View className="gap-1">
          <Text variant="h1" className="text-left">
            {t('health.goal_history_title')}
          </Text>
          <Text variant="muted">{t('health.goal_history_subtitle')}</Text>
        </View>
        <Card>
          <CardContent>
            <Text variant="muted">{t('health.goal_history_no_tracker')}</Text>
          </CardContent>
        </Card>
      </Screen>
    );
  }

  const { defaultDailyGoal, goalChanges, steps } = data;
  const hasChartData = steps.length > 0 || goalChanges.length > 0;

  const chartCard = (
    <Card>
      <CardContent>
        {hasChartData ? (
          <GoalHistoryChart
            steps={steps}
            goalChanges={goalChanges}
            defaultDailyGoal={defaultDailyGoal}
            height={isDesktop ? 260 : 150}
          />
        ) : (
          <Text variant="muted">{t('health.goal_history_no_data')}</Text>
        )}
      </CardContent>
    </Card>
  );

  const goalsCard = (
    <Card>
      <CardContent className="gap-3">
        {defaultDailyGoal !== null ? (
          <Text variant="muted">
            {t('health.goal_history_default_goal', { goal: numberFormat.format(defaultDailyGoal) })}
          </Text>
        ) : null}
        <Separator />
        {goalChanges.length > 0 ? (
          <GoalChangesTable changes={goalChanges} />
        ) : (
          <Text variant="muted">{t('health.goal_history_no_goals')}</Text>
        )}
      </CardContent>
    </Card>
  );

  if (isDesktop) {
    return (
      <Screen scrollable contentClassName="gap-6">
        <View className="gap-1">
          <Text variant="h1" className="text-left">
            {t('health.goal_history_title')}
          </Text>
          <Text variant="muted">{t('health.goal_history_subtitle')}</Text>
          <Text variant="muted">{t('health.goal_history_caveat')}</Text>
        </View>
        <View className="flex-row items-stretch gap-6">
          <View style={{ flex: 6 }}>
            <View className="gap-3">
              <Text variant="h2" className="text-left">
                {t('health.goal_history_section_chart')}
              </Text>
              {chartCard}
            </View>
          </View>
          <View style={{ flex: 4 }}>
            <View className="gap-3">
              <Text variant="h2" className="text-left">
                {t('health.goal_history_section_goals')}
              </Text>
              {goalsCard}
            </View>
          </View>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('health.goal_history_title')}
        </Text>
        <Text variant="muted">{t('health.goal_history_subtitle')}</Text>
        <Text variant="muted">{t('health.goal_history_caveat')}</Text>
      </View>

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('health.goal_history_section_chart')}
        </Text>
        {chartCard}
      </View>

      <View className="gap-3">
        <Text variant="h2" className="text-left">
          {t('health.goal_history_section_goals')}
        </Text>
        {goalsCard}
      </View>
    </Screen>
  );
}
