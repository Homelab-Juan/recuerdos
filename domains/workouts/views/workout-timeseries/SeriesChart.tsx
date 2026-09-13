import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import type { WorkoutSeriesPoint } from '@/domains/workouts/series';

import { Text } from './ui/text';

type SeriesChartProps = {
  points: WorkoutSeriesPoint[];
  color: string;
  label: string;
  unit: string;
  formatValue: (value: number) => string;
  height?: number;
};

function timeLabel(date: string): string {
  return date.length >= 16 ? date.slice(11, 16) : date;
}

/**
 * One stored-sample curve. The path is generated point-for-point from
 * `points`; x is sample order and y is the raw value scaled to the series'
 * own min/max. No smoothing or resampling.
 */
export function SeriesChart({
  points,
  color,
  label,
  unit,
  formatValue,
  height = 110,
}: SeriesChartProps) {
  const { colors } = useTheme();
  const [width, setWidth] = React.useState(0);

  const values = points.map((point) => point.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const range = Math.max(1, max - min);
  const pad = 6;
  const usableHeight = Math.max(1, height - pad * 2);

  const xFor = (index: number): number =>
    points.length === 1 ? width / 2 : (index / (points.length - 1)) * width;
  const yFor = (value: number): number => pad + (1 - (value - min) / range) * usableHeight;

  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(index)} ${yFor(point.value)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${xFor(points.length - 1)} ${height} L ${xFor(0)} ${height} Z`
      : '';

  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text variant="muted">
          {formatValue(max)} {unit}
        </Text>
        <Text variant="muted">{t('workouts.timeseries_samples', { count: points.length })}</Text>
      </View>

      <View
        style={{ height }}
        onLayout={(event) => setWidth(Math.max(0, event.nativeEvent.layout.width))}
      >
        {width > 0 ? (
          <Svg role="img" aria-label={label} width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
            <Line x1={0} y1={height} x2={width} y2={height} stroke={colors.border} strokeWidth={1} />
            {areaPath ? <Path d={areaPath} fill={color} opacity={0.15} /> : null}
            {linePath ? <Path d={linePath} stroke={color} strokeWidth={2} fill="none" /> : null}
          </Svg>
        ) : null}
      </View>

      <View className="flex-row items-center justify-between">
        <Text variant="muted">
          {formatValue(min)} {unit}
        </Text>
        <Text variant="muted">
          {timeLabel(points[0].date)} – {timeLabel(points[points.length - 1].date)}
        </Text>
      </View>
    </View>
  );
}
