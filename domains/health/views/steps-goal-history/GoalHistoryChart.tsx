import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import type { GoalChange, StepsPoint } from '@/domains/health/stepsGoalHistory';

import { Text } from './ui/text';

type GoalSegment = { from: number; to: number; value: number };

/**
 * Goal over time as a step function: each stored goal value is held from its
 * `updatedAt` until the next change, with the default goal as the baseline
 * before the first change. No interpolation between changes — the value is
 * constant across each held interval.
 */
function buildGoalSegments(
  minTime: number,
  maxTime: number,
  defaultDailyGoal: number | null,
  changes: GoalChange[],
): GoalSegment[] {
  const timed = changes
    .filter((change) => change.updatedAt !== null)
    .map((change) => ({ at: change.updatedAt as number, value: change.goal }));

  const segments: GoalSegment[] = [];
  let cursor = minTime;
  let value: number | null = defaultDailyGoal;

  for (const change of timed) {
    if (change.at > maxTime) break;
    if (change.at < minTime) {
      value = change.value;
      continue;
    }
    if (change.at > cursor && value !== null) segments.push({ from: cursor, to: change.at, value });
    cursor = change.at;
    value = change.value;
  }
  if (value !== null && cursor < maxTime) segments.push({ from: cursor, to: maxTime, value });

  return segments;
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function dayLabel(dayKey: string): string {
  return dayKey.length >= 10 ? `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}` : dayKey;
}

type GoalHistoryChartProps = {
  steps: StepsPoint[];
  goalChanges: GoalChange[];
  defaultDailyGoal: number | null;
  height?: number;
};

/**
 * Actual steps (line) and the stored goal history (dashed step function) on a
 * shared time / steps axis. The path is generated point-for-point from the
 * stored values; the whole graphic carries `role="img"` with a summary name.
 */
export function GoalHistoryChart({
  steps,
  goalChanges,
  defaultDailyGoal,
  height = 150,
}: GoalHistoryChartProps) {
  const { colors } = useTheme();
  const [width, setWidth] = React.useState(0);

  const stepTimes = steps.map((point) => point.occurredAt);
  const goalTimes = goalChanges.filter((change) => change.updatedAt !== null).map((change) => change.updatedAt as number);
  const allTimes = [...stepTimes, ...goalTimes];

  const goalValueList = [
    ...goalChanges.map((change) => change.goal),
    ...(defaultDailyGoal !== null ? [defaultDailyGoal] : []),
  ];
  const allValues = [...steps.map((point) => point.value), ...goalValueList];

  const minTime = allTimes.length ? Math.min(...allTimes) : 0;
  const maxTime = allTimes.length ? Math.max(...allTimes) : 0;
  const timeRange = Math.max(1, maxTime - minTime);

  const minValue = allValues.length ? Math.min(...allValues) : 0;
  const maxValue = allValues.length ? Math.max(...allValues) : 0;
  const valueRange = Math.max(1, maxValue - minValue);
  const goalMin = goalValueList.length ? Math.min(...goalValueList) : 0;
  const goalMax = goalValueList.length ? Math.max(...goalValueList) : 0;

  const pad = 6;
  const usableHeight = Math.max(1, height - pad * 2);
  const xFor = (time: number): number => ((time - minTime) / timeRange) * width;
  const yFor = (value: number): number => pad + (1 - (value - minValue) / valueRange) * usableHeight;

  const stepLine = steps
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(point.occurredAt)} ${yFor(point.value)}`)
    .join(' ');

  const goalSegments = buildGoalSegments(minTime, maxTime, defaultDailyGoal, goalChanges)
    .map((segment) => `M ${xFor(segment.from)} ${yFor(segment.value)} L ${xFor(segment.to)} ${yFor(segment.value)}`)
    .join(' ');

  const firstStep = steps[0];
  const lastStep = steps[steps.length - 1];
  const summary = t('health.goal_history_chart_summary', {
    name: t('health.goal_history_title'),
    stepCount: steps.length,
    stepMin: numberFormat.format(minValue),
    stepMax: numberFormat.format(maxValue),
    goalCount: goalChanges.length,
    goalMin: numberFormat.format(goalMin),
    goalMax: numberFormat.format(goalMax),
    from: firstStep ? dayLabel(firstStep.dayKey) : '—',
    to: lastStep ? dayLabel(lastStep.dayKey) : '—',
  });

  return (
    <View className="gap-1">
      <View
        style={{ height }}
        onLayout={(event) => setWidth(Math.max(0, event.nativeEvent.layout.width))}
      >
        {width > 0 ? (
          <Svg role="img" aria-label={summary} width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
            <Line x1={0} y1={height} x2={width} y2={height} stroke={colors.border} strokeWidth={1} />
            {goalSegments ? (
              <Path d={goalSegments} stroke={colors.accent} strokeWidth={2} strokeDasharray="4 3" fill="none" />
            ) : null}
            {stepLine ? <Path d={stepLine} stroke={colors.primary} strokeWidth={2} fill="none" /> : null}
          </Svg>
        ) : null}
      </View>

      <View className="flex-row items-center justify-between">
        <Text variant="muted">
          {numberFormat.format(minValue)} – {numberFormat.format(maxValue)} {t('health.steps_unit_label')}
        </Text>
        <Text variant="muted">
          {firstStep && lastStep ? `${dayLabel(firstStep.dayKey)} – ${dayLabel(lastStep.dayKey)}` : t('health.goal_history_no_steps')}
        </Text>
      </View>
    </View>
  );
}
