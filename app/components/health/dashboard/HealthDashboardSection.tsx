import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { t } from "../../../../src/i18n";
import { healthSharedStyles as shared } from "../common/styles";

type DashboardData = {
  currentWeight?: number;
  goalWeight?: number;
  nextInjectionInDays?: number;
  medication: string;
  differenceFromGoal?: number;
  progressPct?: number;
  estimatedGoalDayKey?: string;
  weightHistory: { dayKey: string; weight: number }[];
  latestEntries: { label: string }[];
  weeklySummary: {
    weightsLogged: number;
    injectionsLogged: number;
    sideEffectsLogged: number;
  };
  medicationStreakWeeks: number;
  latestInjection?: { data?: unknown } | null;
};

type HealthDashboardSectionProps = {
  dashboard: DashboardData;
  onPressEditSetup: () => void;
  optionLabel: (domain: "medication" | "injection_sites", value: string) => string;
  quickActions?: React.ReactNode;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function toShortDayLabel(dayKey: string): string {
  const date = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dayKey;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function toShortDayLabelFromMs(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function buildSpiralPath(
  cx: number,
  cy: number,
  startRadius: number,
  endRadius: number,
  turns: number,
  segments: number,
): { path: string; length: number } {
  const maxTheta = turns * Math.PI * 2;
  const radiusAt = (theta: number) =>
    startRadius + ((endRadius - startRadius) * theta) / maxTheta;

  let path = "";
  let prevX = 0;
  let prevY = 0;
  let length = 0;
  for (let i = 0; i <= segments; i += 1) {
    const theta = (i / segments) * maxTheta;
    const radius = radiusAt(theta);
    const x = cx + Math.cos(theta - Math.PI / 2) * radius;
    const y = cy + Math.sin(theta - Math.PI / 2) * radius;
    if (i > 0) {
      const dx = x - prevX;
      const dy = y - prevY;
      length += Math.sqrt(dx * dx + dy * dy);
    }
    prevX = x;
    prevY = y;
    path += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)} `;
  }
  return { path: path.trim(), length };
}

function SpiralProgress({ pct }: { pct: number }) {
  const size = 112;
  const center = size / 2;
  const spiral = React.useMemo(
    () => buildSpiralPath(center, center, 16, 50, 2.35, 180),
    [center],
  );
  const progressLength = (clamp(pct, 0, 100) / 100) * spiral.length;

  return (
    <View style={styles.spiralWrap}>
      <Svg width={size} height={size}>
        <Path
          d={spiral.path}
          stroke="#2a7a5b"
          strokeWidth={8}
          strokeLinecap="round"
          fill="none"
          opacity={0.28}
        />
        <Path
          d={spiral.path}
          stroke="#d9bf79"
          strokeWidth={8}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${progressLength} ${spiral.length}`}
        />
      </Svg>

      <View style={styles.spiralCenterLabel}>
        <Text style={styles.progressRingText}>{`${Math.round(pct)}%`}</Text>
      </View>
    </View>
  );
}

type RangeKey = "1w" | "1m" | "3m" | "all";
const RANGE_DAYS: Record<RangeKey, number | null> = { "1w": 7, "1m": 30, "3m": 90, "all": null };

function WeightTrendChart({
  points,
  goalWeight,
}: {
  points: { dayKey: string; weight: number }[];
  goalWeight?: number;
}) {
  const [plotWidth, setPlotWidth] = React.useState(0);
  const [range, setRange] = React.useState<RangeKey>("1m");
  const plotHeight = 132;
  const insetX = 18;
  const insetY = 10;
  const dotRadius = 6;

  const rangeButtons: { key: RangeKey; label: string }[] = [
    { key: "1w", label: t("health.period_1w") },
    { key: "1m", label: t("health.period_1m") },
    { key: "3m", label: t("health.period_3m") },
    { key: "all", label: t("health.period_all") },
  ];

  const rangeSelector = (
    <View style={styles.rangeRow}>
      {rangeButtons.map((btn) => (
        <TouchableOpacity
          key={btn.key}
          style={[styles.rangeChip, range === btn.key && styles.rangeChipSelected]}
          onPress={() => setRange(btn.key)}
          activeOpacity={0.75}
        >
          <Text style={[styles.rangeChipText, range === btn.key && styles.rangeChipTextSelected]}>
            {btn.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  if (points.length === 0) {
    return (
      <View style={styles.chartWrap}>
        {rangeSelector}
        <View style={styles.emptyChart}>
          <Text style={styles.emptyChartText}>{t("health.no_weight_data")}</Text>
        </View>
      </View>
    );
  }

  const nowMs = Date.now();
  const maxDays = RANGE_DAYS[range];
  const visible = maxDays
    ? points.filter((p) => {
        const ms = new Date(`${p.dayKey}T12:00:00`).getTime();
        return (nowMs - ms) / 86400000 <= maxDays;
      })
    : [...points];

  if (visible.length === 0) {
    return (
      <View style={styles.chartWrap}>
        {rangeSelector}
        <View style={styles.emptyChart}>
          <Text style={styles.emptyChartText}>{t("health.no_weight_data")}</Text>
        </View>
      </View>
    );
  }

  const weights = visible.map((p) => p.weight);
  const minWeight = Math.min(...weights, goalWeight ?? Number.POSITIVE_INFINITY);
  const maxWeight = Math.max(...weights, goalWeight ?? Number.NEGATIVE_INFINITY);
  const paddedMin = minWeight - 0.5;
  const paddedMax = maxWeight + 0.5;
  const weightRange = Math.max(0.01, paddedMax - paddedMin);

  const times = visible.map((p) => new Date(`${p.dayKey}T12:00:00`).getTime());
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  const timeRange = Math.max(1, maxTime - minTime);

  const chartPoints = visible.map((point) => {
    const ms = new Date(`${point.dayKey}T12:00:00`).getTime();
    const availableWidth = Math.max(0, plotWidth - insetX * 2);
    const x =
      visible.length <= 1
        ? plotWidth / 2
        : insetX + ((ms - minTime) / timeRange) * availableWidth;
    const y = insetY + ((paddedMax - point.weight) / weightRange) * Math.max(0, plotHeight - insetY * 2);
    return { ...point, x, y };
  });

  const availableWidth = Math.max(0, plotWidth - insetX * 2);
  const rawTickMs: number[] = [minTime];

  const firstVisibleDate = new Date(minTime);
  const monthStart = new Date(
    firstVisibleDate.getFullYear(),
    firstVisibleDate.getMonth(),
    1,
    12,
    0,
    0,
    0,
  ).getTime();
  if (monthStart >= minTime && monthStart <= maxTime) {
    rawTickMs.push(monthStart);
  }

  const cursor = new Date(minTime);
  cursor.setHours(12, 0, 0, 0);
  while (cursor.getTime() <= maxTime) {
    if (cursor.getDay() === 1) {
      rawTickMs.push(cursor.getTime());
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  rawTickMs.push(maxTime);

  const uniqueSortedTickMs = Array.from(new Set(rawTickMs)).sort((a, b) => a - b);

  const labelTicks = uniqueSortedTickMs
    .map((ms) => {
      const x =
        visible.length <= 1
          ? plotWidth / 2
          : insetX + ((ms - minTime) / timeRange) * availableWidth;
      return {
        ms,
        x: clamp(x, insetX, Math.max(insetX, plotWidth - insetX)),
      };
    })
    .reduce((acc, tick) => {
      const minGap = 56;
      const last = acc[acc.length - 1];
      if (!last || tick.x - last.x >= minGap) {
        acc.push(tick);
      }
      return acc;
    }, [] as { ms: number; x: number }[]);

  if (labelTicks.length > 0 && labelTicks[labelTicks.length - 1].ms !== maxTime) {
    const endX =
      visible.length <= 1
        ? plotWidth / 2
        : insetX + ((maxTime - minTime) / timeRange) * availableWidth;
    labelTicks.push({
      ms: maxTime,
      x: clamp(endX, insetX, Math.max(insetX, plotWidth - insetX)),
    });
  }

  return (
    <View style={styles.chartWrap}>
      {rangeSelector}
      <View style={styles.chartCanvasWrap} onLayout={(event) => setPlotWidth(event.nativeEvent.layout.width)}>
        {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => (
          <View
            key={`grid-${idx}`}
            style={[styles.gridLine, { top: insetY + ratio * Math.max(0, plotHeight - insetY * 2) }]}
          />
        ))}

        {chartPoints.map((point, index) => {
          if (index === 0) return null;
          const prev = chartPoints[index - 1];
          const dx = point.x - prev.x;
          const dy = point.y - prev.y;
          const length = Math.sqrt(dx * dx + dy * dy);
          const angle = Math.atan2(dy, dx);

          return (
            <View
              key={`segment-${point.dayKey}-${index}`}
              style={[
                styles.lineSegment,
                {
                  left: (prev.x + point.x) / 2 - length / 2,
                  top: (prev.y + point.y) / 2 - 1.5,
                  width: length,
                  transform: [{ rotate: `${angle}rad` }],
                },
              ]}
            />
          );
        })}

        {chartPoints.map((point) => (
          <View
            key={point.dayKey}
            style={[styles.pointDot, { left: point.x - dotRadius, top: point.y - dotRadius }]}
          />
        ))}

        {goalWeight !== undefined ? (
          <View
            style={[
              styles.goalLine,
              {
                top:
                  insetY +
                  ((paddedMax - goalWeight) / weightRange) * Math.max(0, plotHeight - insetY * 2),
              },
            ]}
          />
        ) : null}
      </View>

      <View style={styles.chartLabelsRow}>
        {labelTicks.map((tick) => (
          <Text
            key={`tick-${tick.ms}`}
            style={[
              styles.chartXAxisLabel,
              { left: clamp(tick.x - 26, 2, Math.max(2, plotWidth - 52)) },
            ]}
          >
            {toShortDayLabelFromMs(tick.ms)}
          </Text>
        ))}
      </View>

      <View style={styles.chartLegendBottom}>
        {goalWeight !== undefined ? (
          <Text style={styles.chartLegendText}>
            {t("health.goal_short")}: {goalWeight.toFixed(1)}
            {t("common.unit_kg")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function HealthDashboardSection({
  dashboard,
  onPressEditSetup,
  optionLabel,
  quickActions,
}: HealthDashboardSectionProps) {
  const progressPct = React.useMemo(() => {
    const goal = dashboard.goalWeight;
    const current = dashboard.currentWeight;
    const first = dashboard.weightHistory[0]?.weight;

    if (goal === undefined || current === undefined || first === undefined) {
      return clamp(dashboard.progressPct ?? 0, 0, 100);
    }

    const initialDistance = Math.abs(first - goal);
    if (initialDistance < 0.0001) {
      return 100;
    }

    const currentDistance = Math.abs(current - goal);
    const pct = ((initialDistance - currentDistance) / initialDistance) * 100;
    return clamp(pct, 0, 100);
  }, [dashboard.currentWeight, dashboard.goalWeight, dashboard.progressPct, dashboard.weightHistory]);
  const nextInjection = dashboard.nextInjectionInDays ?? t("common.value_not_available");

  const latestInjectionData = (dashboard.latestInjection?.data ?? null) as Record<string, unknown> | null;
  const latestInjectionPayload =
    latestInjectionData && typeof latestInjectionData.payload === "object" && latestInjectionData.payload
      ? (latestInjectionData.payload as Record<string, unknown>)
      : null;
  const latestSite =
    latestInjectionPayload && typeof latestInjectionPayload.site === "string"
      ? optionLabel("injection_sites", latestInjectionPayload.site)
      : latestInjectionData && typeof latestInjectionData.site === "string"
        ? optionLabel("injection_sites", latestInjectionData.site)
        : null;

  return (
    <>
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <Text style={styles.heroDay}>{t("common.day_today")}</Text>
          <Text style={styles.heroMetaLabel}>{t("health.goal_value")}</Text>
        </View>

        <View style={styles.heroMainRow}>
          <View style={styles.metricBlock}>
            <Text style={styles.metricLabel}>{t("health.weight_value")}:</Text>
            <Text style={styles.metricValue}>
              {dashboard.currentWeight?.toFixed(1) ?? t("common.value_not_available")}
              {t("common.unit_kg")}
            </Text>
          </View>

          <SpiralProgress pct={progressPct} />

          <View style={styles.metricBlockRight}>
            <Text style={styles.metricLabel}>{t("health.goal_value")}:</Text>
            <Text style={styles.metricValue}>
              {dashboard.goalWeight?.toFixed(1) ?? t("common.value_not_available")}
              {t("common.unit_kg")}
            </Text>
          </View>
        </View>

        <View style={styles.heroBottomRow}>
          <View style={styles.heroBottomTextWrap}>
            <Text style={styles.heroSub}>
              {t("health.medication")}: <Text style={styles.heroSubStrong}>{optionLabel("medication", dashboard.medication)}</Text>
            </Text>
            <Text style={styles.heroSub}>
              {t("health.next_injection")}: <Text style={styles.heroSubStrong}>{nextInjection} {t("health.days")}</Text>
              {latestSite ? ` (${latestSite})` : ""}
            </Text>
          </View>

          <TouchableOpacity style={styles.ghostBtn} onPress={onPressEditSetup}>
            <Text style={styles.ghostBtnText}>{t("health.edit_setup")}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {quickActions}

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.weight_trend")}</Text>
        <WeightTrendChart points={dashboard.weightHistory} goalWeight={dashboard.goalWeight} />
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.weekly_summary")}</Text>
        <View style={styles.weeklyRow}>
          <View style={styles.weeklyMainCol}>
            <Text style={styles.statText}>{t("health.weight_logs")}: {dashboard.weeklySummary.weightsLogged}</Text>
            <Text style={styles.statText}>{t("health.injections")}: {dashboard.weeklySummary.injectionsLogged}</Text>
            <Text style={styles.statText}>{t("health.side_effects")}: {dashboard.weeklySummary.sideEffectsLogged}</Text>
            <Text style={styles.statText}>{t("health.medication_streak")}: {dashboard.medicationStreakWeeks}</Text>
          </View>
          <View style={styles.weeklyAsideCol}>
            <View style={styles.asideBadge}>
              <Text style={styles.asideBadgeTitle}>{t("health.side_effects")}</Text>
              <Text style={styles.asideBadgeValue}>
                {dashboard.weeklySummary.sideEffectsLogged > 0
                  ? String(dashboard.weeklySummary.sideEffectsLogged)
                  : "-"}
              </Text>
            </View>
            <View style={styles.streakCard}>
              <Text style={styles.streakLabel}>{t("health.medication_streak")}</Text>
              <View style={styles.streakTrack}>
                <View
                  style={[
                    styles.streakFill,
                    {
                      width: `${clamp((dashboard.medicationStreakWeeks / 8) * 100, 0, 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          </View>
        </View>
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.progress_title")}</Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>
        <Text style={styles.statText}>
          {t("health.difference_from_goal")}: {dashboard.differenceFromGoal?.toFixed(1) ?? t("common.value_not_available")}
          {t("common.unit_kg")} ({`${progressPct.toFixed(1)}%`})
        </Text>
        <Text style={styles.statText}>
          {t("health.estimated_goal_date")}: {dashboard.estimatedGoalDayKey ?? t("common.value_not_available")}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    backgroundColor: "#0f5941",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: "#c9b36b",
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
    gap: 10,
  },
  heroTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  heroDay: {
    color: "#c9eddc",
    fontSize: 14,
    fontWeight: "500",
  },
  heroMetaLabel: {
    color: "#c9eddc",
    fontSize: 14,
    fontWeight: "500",
  },
  heroMainRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  metricBlock: {
    flex: 1,
  },
  metricBlockRight: {
    flex: 1,
    alignItems: "flex-end",
  },
  metricLabel: {
    color: "#deefe7",
    fontSize: 14,
    fontWeight: "500",
  },
  metricValue: {
    color: "#f6fff9",
    fontSize: 25,
    lineHeight: 32,
    fontWeight: "800",
    marginTop: 2,
  },
  progressRingOuter: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: "#1f7b5b",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#d7bf78",
  },
  progressRingMiddle: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: "#1a6c4f",
    alignItems: "center",
    justifyContent: "center",
  },
  progressRingInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: "#0f5941",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#c7ab63",
  },
  progressRingText: {
    color: "#f2fff7",
    fontWeight: "800",
    fontSize: 16,
  },
  spiralWrap: {
    width: 112,
    height: 112,
    alignItems: "center",
    justifyContent: "center",
  },
  spiralCenterLabel: {
    position: "absolute",
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "#0f5941",
    borderWidth: 2,
    borderColor: "#c7ab63",
    alignItems: "center",
    justifyContent: "center",
  },
  heroBottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  heroBottomTextWrap: {
    flex: 1,
  },
  heroSub: {
    color: "#dbf7e7",
    marginTop: 2,
    fontSize: 14,
  },
  heroSubStrong: {
    color: "#ffffff",
    fontWeight: "700",
  },
  ghostBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#2f7659",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  ghostBtnText: {
    color: "#d9efe5",
    fontWeight: "700",
    fontSize: 15,
  },
  progressTrack: {
    marginTop: 12,
    height: 12,
    borderRadius: 999,
    backgroundColor: "#dfe5e3",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#2f7a5c",
  },
  statText: {
    marginTop: 7,
    color: "#355244",
    fontSize: 16,
  },
  listItem: {
    marginTop: 7,
    color: "#304a3f",
    fontSize: 16,
  },
  chartWrap: {
    marginTop: 8,
  },
  chartCanvasWrap: {
    marginTop: 6,
    height: 142,
    borderRadius: 18,
    backgroundColor: "#eef7f2",
    borderWidth: 1,
    borderColor: "#d4e7db",
    overflow: "hidden",
    paddingVertical: 6,
    position: "relative",
  },
  gridLine: {
    position: "absolute",
    left: 14,
    right: 14,
    borderTopWidth: 1,
    borderColor: "rgba(46, 105, 78, 0.14)",
  },
  lineSegment: {
    position: "absolute",
    height: 3,
    borderRadius: 4,
    backgroundColor: "#1f6a4d",
  },
  pointDot: {
    position: "absolute",
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#f7fffa",
    borderWidth: 3,
    borderColor: "#1f6a4d",
  },
  goalLine: {
    position: "absolute",
    left: 14,
    right: 14,
    borderTopWidth: 1,
    borderColor: "rgba(198, 165, 87, 0.75)",
  },
  chartLabelsRow: {
    marginTop: 8,
    position: "relative",
    height: 22,
  },
  chartXAxisLabel: {
    position: "absolute",
    color: "#456658",
    fontSize: 12,
    fontWeight: "500",
    width: 52,
    textAlign: "center",
  },
  chartLegendBottom: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  chartLegendText: {
    color: "#4d6a5b",
    fontSize: 12,
  },
  rangeRow: {
    marginTop: 8,
    alignSelf: "center",
    flexDirection: "row",
    backgroundColor: "#d7dfdb",
    borderRadius: 999,
    padding: 3,
    gap: 4,
  },
  rangeChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  rangeChipSelected: {
    backgroundColor: "#245e46",
  },
  rangeChipText: {
    color: "#3f5e50",
    fontSize: 13,
    fontWeight: "500",
  },
  rangeChipTextSelected: {
    color: "#edf8f2",
  },
  emptyChart: {
    marginTop: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#d9e5dd",
    padding: 16,
    backgroundColor: "#f7fbf9",
  },
  emptyChartText: {
    color: "#577565",
  },
  weeklyRow: {
    marginTop: 4,
    flexDirection: "row",
    gap: 12,
  },
  weeklyMainCol: {
    flex: 1,
  },
  weeklyAsideCol: {
    width: 170,
    gap: 10,
  },
  asideBadge: {
    borderRadius: 12,
    backgroundColor: "#e7eeea",
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  asideBadgeTitle: {
    color: "#20352c",
    fontWeight: "600",
    fontSize: 13,
  },
  asideBadgeValue: {
    marginTop: 2,
    color: "#284539",
    fontSize: 18,
    fontWeight: "700",
  },
  streakCard: {
    borderRadius: 12,
    backgroundColor: "#e1ebe6",
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 6,
  },
  streakLabel: {
    color: "#304b3f",
    fontWeight: "600",
    fontSize: 13,
  },
  streakTrack: {
    width: "100%",
    height: 8,
    borderRadius: 999,
    backgroundColor: "#c7d3cd",
    overflow: "hidden",
  },
  streakFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#2f7a5c",
  },
});
