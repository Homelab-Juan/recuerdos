/**
 * Block renderer registry.
 *
 * The one place a ViewSpec becomes pixels. Every block type in the zod union
 * has exactly one hand-written component here, using the existing `useTheme()`
 * tokens and the `shared/ui` kit. Because the model emits data and this file
 * emits markup, a generated view inherits the app's accessibility floor
 * instead of having to earn it per generation.
 *
 * A11y notes that the axe gate depends on:
 *  - every chart is a labelled `figure` with a text summary, because SVG alone
 *    is unreadable to a screen reader;
 *  - tables use real `row`/`columnheader` roles via RN Web semantics;
 *  - insight tone is conveyed by text, not colour alone.
 */
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { Block, Series, ViewSpec } from '../viewSpec';

// ── Formatting ────────────────────────────────────────────────────────────────

function formatValue(value: number, format: 'number' | 'currency' | 'percent', unit?: string): string {
  if (format === 'currency') {
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(value);
  }
  if (format === 'percent') {
    return `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(value)}%`;
  }
  const rounded = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value);
  return unit ? `${rounded} ${unit}` : rounded;
}

/** Screen-reader prose for a series, so a chart is never a silent image. */
function describeSeries(series: Series, format: 'number' | 'currency' | 'percent'): string {
  const values = series.values;
  if (values.length === 0) return 'No data';
  const total = values.reduce((sum, value) => sum + value, 0);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const peakIndex = values.indexOf(max);
  const peakLabel = series.categories?.[peakIndex];
  const parts = [
    `${values.length} points`,
    `total ${formatValue(total, format, series.unit)}`,
    `highest ${formatValue(max, format, series.unit)}${peakLabel ? ` on ${peakLabel}` : ''}`,
  ];
  if (values.length > 1) parts.push(`lowest ${formatValue(min, format, series.unit)}`);
  return parts.join(', ');
}

function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

// ── Chart primitives ──────────────────────────────────────────────────────────

const AXIS_FONT = 10;

function BarChart({ series, format, height }: { series: Series; format: 'number' | 'currency' | 'percent'; height: number }) {
  const { colors } = useTheme();
  const [width, setWidth] = React.useState(0);

  const values = series.values;
  const dataMax = Math.max(...values, 0);
  const max = niceCeiling(dataMax);
  const labelHeight = 18;
  const plotHeight = Math.max(1, height - labelHeight);
  const slot = values.length > 0 ? width / values.length : 0;
  // Leave room for the value label on the tallest bar without clipping it.
  const barWidth = Math.max(2, Math.min(28, slot * 0.62));
  // A single series is the common case and should read as the accent, not as
  // the muted colour the multi-series palette reserves for "other".
  const barColor = colors.primary;
  const peakIndex = dataMax > 0 ? values.indexOf(dataMax) : -1;
  // Per-bar value labels only when the slot can hold one. Past that density the
  // labels overlap into an unreadable band, so only the peak keeps its label and
  // the scale moves to the axis instead.
  const labelEvery = slot >= 44 ? 1 : 0;
  const showAxisScale = slot < 44;

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Bar chart. ${describeSeries(series, format)}`}
    >
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Line
            x1={0}
            y1={plotHeight}
            x2={width}
            y2={plotHeight}
            stroke={colors.chart.grid}
            strokeWidth={1}
          />
          {showAxisScale && dataMax > 0 ? (
            <SvgText
              x={0}
              y={11}
              fontSize={AXIS_FONT}
              fill={colors.subtext}
              textAnchor="start"
            >
              {`max ${formatValue(dataMax, format)}`}
            </SvgText>
          ) : null}
          {values.map((value, index) => {
            const barHeight = max > 0 ? (Math.max(0, value) / max) * (plotHeight - 14) : 0;
            const x = slot * index + (slot - barWidth) / 2;
            const y = plotHeight - barHeight;
            const isLabelled =
              value > 0 && (labelEvery === 1 || index === peakIndex);
            return (
              <G key={`bar-${index}`}>
                <Rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={Math.max(1, barHeight)}
                  rx={Math.min(4, barWidth / 2)}
                  fill={barColor}
                  opacity={index === peakIndex && labelEvery === 0 ? 1 : 0.92}
                />
                {isLabelled ? (
                  <SvgText
                    x={x + barWidth / 2}
                    y={Math.max(showAxisScale ? 26 : 9, y - 4)}
                    fontSize={AXIS_FONT}
                    fill={colors.subtext}
                    textAnchor="middle"
                  >
                    {formatValue(value, format)}
                  </SvgText>
                ) : null}
              </G>
            );
          })}
          {series.categories && slot > 26
            ? series.categories.map((label, index) => {
                const centre = slot * index + slot / 2;
                // Thin the labels when they would collide rather than overlap.
                const stride = Math.ceil(26 / Math.max(1, slot));
                if (index % stride !== 0) return null;
                return (
                  <SvgText
                    key={`label-${index}`}
                    x={centre}
                    y={height - 5}
                    fontSize={AXIS_FONT}
                    fill={colors.subtext}
                    textAnchor="middle"
                  >
                    {label.length > 6 ? `${label.slice(0, 5)}…` : label}
                  </SvgText>
                );
              })
            : null}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
    </View>
  );
}

function LineChart({ series, format, height }: { series: Series; format: 'number' | 'currency' | 'percent'; height: number }) {
  const { colors } = useTheme();
  const [width, setWidth] = React.useState(0);

  const values = series.values;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-9, max - min);
  const labelHeight = 18;
  const plotHeight = Math.max(1, height - labelHeight);
  const pad = 8;

  const xFor = (index: number): number =>
    values.length <= 1 ? width / 2 : (index / (values.length - 1)) * width;
  const yFor = (value: number): number =>
    pad + (1 - (value - min) / span) * (plotHeight - pad * 2);

  const path = values
    .map((value, index) => `${index === 0 ? 'M' : 'L'} ${xFor(index)} ${yFor(value)}`)
    .join(' ');

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Line chart. ${describeSeries(series, format)}`}
    >
      {width > 0 && values.length > 0 ? (
        <Svg width={width} height={height}>
          <Line
            x1={0}
            y1={plotHeight}
            x2={width}
            y2={plotHeight}
            stroke={colors.chart.grid}
            strokeWidth={1}
          />
          <Path d={path} stroke={colors.primary} strokeWidth={2} fill="none" />
          {values.map((value, index) => (
            <Circle
              key={`pt-${index}`}
              cx={xFor(index)}
              cy={yFor(value)}
              r={3}
              fill={colors.primary}
            />
          ))}
          {series.categories && values.length <= 8
            ? series.categories.map((label, index) => (
                <SvgText
                  key={`label-${index}`}
                  x={xFor(index)}
                  y={height - 4}
                  fontSize={AXIS_FONT}
                  fill={colors.subtext}
                  textAnchor="middle"
                >
                  {label.length > 6 ? `${label.slice(0, 5)}…` : label}
                </SvgText>
              ))
            : null}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
    </View>
  );
}

function DonutChart({ series, format, height }: { series: Series; format: 'number' | 'currency' | 'percent'; height: number }) {
  const { colors } = useTheme();
  const [width, setWidth] = React.useState(0);

  const values = series.values;
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  const categories = series.categories ?? values.map((_, index) => `Item ${index + 1}`);

  // A fixed hue rotation keeps adjacent wedges distinguishable in both themes
  // without needing a named token per category (there are unbounded categories).
  const palette = [
    colors.chart.income,
    colors.chart.expense,
    colors.chart.savings,
    colors.chart.investment,
    colors.chart.neutral,
  ];

  const size = Math.min(width, height);
  const radius = size / 2;
  const stroke = Math.max(12, size * 0.22);
  const inner = radius - stroke / 2;
  const circumference = 2 * Math.PI * inner;

  let offset = 0;
  const arcs = values.map((value, index) => {
    const fraction = total > 0 ? Math.max(0, value) / total : 0;
    const dash = fraction * circumference;
    const arc = { index, dash, gap: circumference - dash, offset, fraction, category: categories[index] ?? '' };
    offset += dash;
    return arc;
  });

  const hasData = total > 0 && values.length > 0;

  return (
    <View
      className="gap-3"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Donut chart. ${describeSeries(series, format)}`}
    >
      {width > 0 && hasData ? (
        <View style={{ alignItems: 'center' }}>
          <Svg width={size} height={size}>
            {/* `origin` is not a react-native-svg prop: it reaches react-dom on
                web as a kebab-cased `transform-origin` attribute, which React
                rejects. The rotation pivot is set with `originX`/`originY`. */}
            <G rotation={-90} originX={radius} originY={radius}>
              <Circle
                cx={radius}
                cy={radius}
                r={inner}
                stroke={colors.chart.grid}
                strokeWidth={stroke}
                fill="none"
              />
              {arcs.map((arc) => (
                <Circle
                  key={`arc-${arc.index}`}
                  cx={radius}
                  cy={radius}
                  r={inner}
                  stroke={palette[arc.index % palette.length]}
                  strokeWidth={stroke}
                  strokeDasharray={`${arc.dash} ${arc.gap}`}
                  strokeDashoffset={-arc.offset}
                  fill="none"
                />
              ))}
            </G>
          </Svg>
        </View>
      ) : null}
      {hasData ? (
        <View className="gap-1.5">
          {arcs.slice(0, 8).map((arc) => (
            <View
              key={`legend-${arc.index}`}
              className="flex-row items-center justify-between gap-2"
            >
              <View className="flex-row flex-1 items-center gap-2">
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: palette[arc.index % palette.length],
                  }}
                />
                <Caption className="flex-1" numberOfLines={1}>
                  {arc.category}
                </Caption>
              </View>
              <Micro className="text-subtext">
                {formatValue(arc.fraction * 100, 'percent')}
              </Micro>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ── Block components ──────────────────────────────────────────────────────────

function toneColor(colors: ReturnType<typeof useTheme>['colors'], tone: string): string {
  switch (tone) {
    case 'positive':
    case 'success':
      return colors.success;
    case 'critical':
    case 'danger':
      return colors.danger;
    case 'warning':
      return colors.warning;
    case 'primary':
      return colors.primary;
    default:
      return colors.subtext;
  }
}

function KpiBlock({ block }: { block: Extract<Block, { type: 'kpi' }> }) {
  const { colors, tokens } = useTheme();
  const deltaTone =
    block.delta === undefined || block.delta === 0
      ? colors.subtext
      : (block.delta > 0) === (block.deltaPositiveIsGood ?? true)
        ? colors.success
        : colors.danger;

  return (
    <Card>
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={[
          block.label,
          block.display ?? formatValue(block.value, 'number'),
          block.delta !== undefined ? `${block.delta > 0 ? 'up' : 'down'} ${Math.abs(block.delta).toFixed(1)} percent` : null,
        ]
          .filter(Boolean)
          .join(', ')}
        className="gap-1"
      >
        <Caption className="text-subtext">{block.label}</Caption>
        <View className="flex-row flex-wrap items-baseline gap-2">
          <TitleM>{block.display ?? formatValue(block.value, 'number', block.unit)}</TitleM>
          {block.delta !== undefined && Math.abs(block.delta) >= 0.05 ? (
            <Caption style={{ color: deltaTone }}>
              {block.delta > 0 ? '▲' : '▼'} {Math.abs(block.delta).toFixed(1)}%
            </Caption>
          ) : null}
        </View>
        {block.hint ? <Micro className="text-subtext">{block.hint}</Micro> : null}
      </View>
      <View style={{ height: tokens.radius.sm }} />
    </Card>
  );
}

function StatGroupBlock({ block }: { block: Extract<Block, { type: 'statGroup' }> }) {
  const { tokens } = useTheme();
  return (
    <Card>
      {block.title ? <TitleM>{block.title}</TitleM> : null}
      <View
        className="flex-row flex-wrap"
        style={{ gap: tokens.radius.sm }}
      >
        {block.stats.map((stat, index) => (
          <View
            key={stat.id ?? `stat-${index}`}
            accessible
            accessibilityRole="text"
            accessibilityLabel={`${stat.label}: ${stat.display ?? formatValue(stat.value, 'number')}`}
            style={{
              flexGrow: 1,
              flexBasis: 100,
              minWidth: 96,
            }}
            className="gap-0.5"
          >
            <Micro className="text-subtext">{stat.label}</Micro>
            <TitleM>{stat.display ?? formatValue(stat.value, 'number', stat.unit)}</TitleM>
          </View>
        ))}
      </View>
    </Card>
  );
}

function ChartBlock({ block }: { block: Extract<Block, { type: 'bar' | 'line' | 'donut' }> }) {
  const { colors } = useTheme();
  const primary = block.series[0];
  return (
    <Card>
      {block.title ? <TitleM>{block.title}</TitleM> : null}
      {block.subtitle ? <Caption className="text-subtext">{block.subtitle}</Caption> : null}
      {block.type === 'bar' ? (
        <BarChart series={primary} format={block.format} height={block.height ?? 180} />
      ) : block.type === 'line' ? (
        <LineChart series={primary} format={block.format} height={block.height ?? 180} />
      ) : (
        <DonutChart series={primary} format={block.format} height={block.height ?? 200} />
      )}
      {block.series.length > 1 ? (
        <View className="gap-1" style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
          {block.series.slice(1).map((series) => (
            <View
              key={series.label}
              accessible
              accessibilityRole="text"
              accessibilityLabel={describeSeries(series, block.format)}
              className="flex-row items-baseline justify-between gap-2"
            >
              <Caption className="text-subtext">{series.label}</Caption>
              <Caption>{formatValue(series.values.reduce((a, b) => a + b, 0), block.format)}</Caption>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function TableBlock({ block }: { block: Extract<Block, { type: 'table' }> }) {
  const { colors, tokens } = useTheme();
  return (
    <Card>
      {block.title ? <TitleM>{block.title}</TitleM> : null}
      <View role="table" accessible accessibilityLabel={block.title ?? 'Data table'}>
        <View
          className="flex-row"
          style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 6 }}
        >
          {block.columns.map((column) => (
            <View
              key={`head-${column.key}`}
              role="columnheader"
              style={{ flex: column.numeric ? 1 : 2, paddingHorizontal: 4 }}
            >
              <Micro className="text-subtext" style={column.numeric ? { textAlign: 'right' } : undefined}>
                {column.header}
              </Micro>
            </View>
          ))}
        </View>
        {block.rows.map((row, rowIndex) => (
          <View
            key={`row-${rowIndex}`}
            role="row"
            className="flex-row"
            style={{
              paddingVertical: 8,
              borderBottomWidth: rowIndex === block.rows.length - 1 ? 0 : 1,
              borderBottomColor: colors.border,
            }}
          >
            {block.columns.map((column) => {
              const raw = row[column.key];
              const text = raw === null || raw === undefined ? '—' : String(raw);
              return (
                <View
                  key={`cell-${rowIndex}-${column.key}`}
                  role="cell"
                  style={{ flex: column.numeric ? 1 : 2, paddingHorizontal: 4, justifyContent: 'center' }}
                >
                  <Caption numberOfLines={column.truncate === false ? undefined : 1}>
                    {text}
                  </Caption>
                </View>
              );
            })}
          </View>
        ))}
      </View>
      {block.rows.length === 0 ? <Caption className="text-subtext">No rows</Caption> : null}
      <View style={{ height: tokens.radius.sm }} />
    </Card>
  );
}

function ListBlock({ block }: { block: Extract<Block, { type: 'list' }> }) {
  const { colors } = useTheme();
  return (
    <Card>
      {block.title ? <TitleM>{block.title}</TitleM> : null}
      <View>
        {block.items.map((item, index) => (
          <View
            key={`item-${index}`}
            accessible
            accessibilityRole="text"
            accessibilityLabel={[item.title, item.subtitle, item.value].filter(Boolean).join(', ')}
            className="flex-row items-center justify-between gap-3"
            style={{
              paddingVertical: 10,
              borderBottomWidth: index === block.items.length - 1 ? 0 : 1,
              borderBottomColor: colors.border,
            }}
          >
            <View className="flex-1 gap-0.5">
              <Body numberOfLines={1}>{item.title}</Body>
              {item.subtitle ? (
                <Micro className="text-subtext" numberOfLines={1}>
                  {item.subtitle}
                </Micro>
              ) : null}
            </View>
            {item.value ? (
              <Body style={{ color: toneColor(colors, item.tone ?? 'neutral') }}>{item.value}</Body>
            ) : null}
          </View>
        ))}
      </View>
    </Card>
  );
}

function TimelineBlock({ block }: { block: Extract<Block, { type: 'timeline' }> }) {
  const { colors } = useTheme();
  return (
    <Card>
      {block.title ? <TitleM>{block.title}</TitleM> : null}
      <View>
        {block.entries.map((entry, index) => (
          <View
            key={`entry-${index}`}
            accessible
            accessibilityRole="text"
            accessibilityLabel={[entry.date, entry.title, entry.detail].filter(Boolean).join(', ')}
            className="flex-row gap-3"
            style={{ paddingVertical: 8 }}
          >
            <View className="items-center" style={{ width: 10 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  marginTop: 5,
                  backgroundColor: index === 0 ? colors.primary : colors.chart.grid,
                }}
              />
              {index < block.entries.length - 1 ? (
                <View style={{ width: 1, flex: 1, backgroundColor: colors.border, marginTop: 2 }} />
              ) : null}
            </View>
            <View className="flex-1 gap-0.5">
              <View className="flex-row items-baseline justify-between gap-2">
                <Body numberOfLines={2}>{entry.title}</Body>
                {entry.amount !== undefined ? (
                  <Caption>{formatValue(entry.amount, 'currency')}</Caption>
                ) : null}
              </View>
              <Micro className="text-subtext">
                {entry.date}
                {entry.detail ? ` · ${entry.detail}` : ''}
              </Micro>
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}

function TextBlock({ block }: { block: Extract<Block, { type: 'text' }> }) {
  return (
    <Card>
      <Body className="text-subtext">{block.text}</Body>
    </Card>
  );
}

const INSIGHT_PREFIX: Record<string, string> = {
  neutral: '',
  positive: 'Good: ',
  warning: 'Watch: ',
  critical: 'Attention: ',
};

function InsightBlock({ block }: { block: Extract<Block, { type: 'insight' }> }) {
  const { colors } = useTheme();
  const accent = toneColor(colors, block.insight.tone);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={block.insight.text}
      className="flex-row gap-3"
      style={{
        borderLeftWidth: 3,
        borderLeftColor: accent,
        backgroundColor: colors.card,
        borderRadius: 12,
        padding: 14,
      }}
    >
      <View style={{ width: 3, backgroundColor: accent, borderRadius: 2 }} />
      <View className="flex-1">
        {/* Tone is stated in words as well as colour, so it survives greyscale
            and colour-blind rendering. */}
        <Body>
          {INSIGHT_PREFIX[block.insight.tone] ? (
            <Body style={{ color: accent, fontWeight: '600' }}>
              {INSIGHT_PREFIX[block.insight.tone]}
            </Body>
          ) : null}
          {block.insight.text}
        </Body>
      </View>
    </View>
  );
}

// ── Registry ──────────────────────────────────────────────────────────────────

const RENDERERS: Record<Block['type'], (props: { block: never }) => React.ReactElement | null> = {
  kpi: KpiBlock as never,
  statGroup: StatGroupBlock as never,
  bar: ChartBlock as never,
  line: ChartBlock as never,
  donut: ChartBlock as never,
  table: TableBlock as never,
  list: ListBlock as never,
  timeline: TimelineBlock as never,
  text: TextBlock as never,
  insight: InsightBlock as never,
};

export function renderBlock(block: Block): React.ReactElement | null {
  const Renderer = RENDERERS[block.type] as ((props: { block: Block }) => React.ReactElement | null) | undefined;
  if (!Renderer) return null;
  return <Renderer block={block} />;
}

/** Render a whole spec. Unknown block types are skipped, not fatal. */
export function ViewSpecRenderer({ spec, gap = 12 }: { spec: ViewSpec; gap?: number }) {
  return (
    <View style={{ gap }}>
      {spec.blocks.map((block) => (
        <View key={block.id}>{renderBlock(block)}</View>
      ))}
    </View>
  );
}

export { formatValue, describeSeries };
