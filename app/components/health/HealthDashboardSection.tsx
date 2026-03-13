import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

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
};

type HealthDashboardSectionProps = {
  dashboard: DashboardData;
  onPressEditSetup: () => void;
  optionLabel: (domain: "medication", value: string) => string;
  localizeEntryLabel: (label: string) => string;
};

function WeightTrendChart({
  points,
  goalWeight,
}: {
  points: { dayKey: string; weight: number }[];
  goalWeight?: number;
}) {
  if (points.length === 0) {
    return (
      <View style={styles.emptyChart}>
        <Text style={styles.emptyChartText}>{t("health.no_weight_data")}</Text>
      </View>
    );
  }

  const min = Math.min(...points.map((p) => p.weight), goalWeight ?? Number.POSITIVE_INFINITY);
  const max = Math.max(...points.map((p) => p.weight), goalWeight ?? Number.NEGATIVE_INFINITY);
  const range = Math.max(0.001, max - min);
  const visible = points.slice(-14);

  return (
    <View style={styles.chartWrap}>
      <View style={styles.chartBars}>
        {visible.map((point) => {
          const ratio = (point.weight - min) / range;
          const height = 30 + ratio * 80;
          return (
            <View key={point.dayKey} style={styles.barSlot}>
              <View style={[styles.bar, { height }]} />
            </View>
          );
        })}
      </View>
      <View style={styles.chartLegend}>
        <Text style={styles.chartLegendText}>{t("health.min")}: {min.toFixed(1)}{t("common.unit_kg")}</Text>
        <Text style={styles.chartLegendText}>{t("health.max")}: {max.toFixed(1)}{t("common.unit_kg")}</Text>
        {goalWeight !== undefined ? (
          <Text style={styles.chartLegendText}>{t("health.goal_short")}: {goalWeight.toFixed(1)}{t("common.unit_kg")}</Text>
        ) : null}
      </View>
    </View>
  );
}

export function HealthDashboardSection({
  dashboard,
  onPressEditSetup,
  optionLabel,
  localizeEntryLabel,
}: HealthDashboardSectionProps) {
  return (
    <>
      <View style={styles.heroCard}>
        <View>
          <Text style={styles.heroDay}>{t("common.day_today")}</Text>
          <Text style={styles.heroMetric}>{t("health.weight_value")}: {dashboard.currentWeight?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}</Text>
          <Text style={styles.heroMetric}>{t("health.goal_value")}: {dashboard.goalWeight?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}</Text>
          <Text style={styles.heroSub}>
            {t("health.next_injection")}: {dashboard.nextInjectionInDays ?? t("common.value_not_available")} {t("health.days")}
          </Text>
          <Text style={styles.heroSub}>{t("health.medication")}: {optionLabel("medication", dashboard.medication)}</Text>
        </View>
        <TouchableOpacity style={styles.ghostBtn} onPress={onPressEditSetup}>
          <Text style={styles.ghostBtnText}>{t("health.edit_setup")}</Text>
        </TouchableOpacity>
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.progress_title")}</Text>
        <Text style={styles.statText}>
          {t("health.difference_from_goal")}: {dashboard.differenceFromGoal?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}
        </Text>
        <Text style={styles.statText}>
          {t("health.progress")}: {dashboard.progressPct !== undefined ? `${dashboard.progressPct.toFixed(1)}%` : t("common.value_not_available")}
        </Text>
        <Text style={styles.statText}>
          {t("health.estimated_goal_date")}: {dashboard.estimatedGoalDayKey ?? t("common.value_not_available")}
        </Text>
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.weight_trend")}</Text>
        <WeightTrendChart points={dashboard.weightHistory} goalWeight={dashboard.goalWeight} />
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.latest_entry")}</Text>
        {dashboard.latestEntries.length === 0 ? (
          <Text style={shared.cardSubtitle}>{t("health.no_entries_today")}</Text>
        ) : (
          dashboard.latestEntries.map((item, idx) => (
            <Text key={`${item.label}-${idx}`} style={styles.listItem}>• {localizeEntryLabel(item.label)}</Text>
          ))
        )}
      </View>

      <View style={shared.card}>
        <Text style={shared.cardTitle}>{t("health.weekly_summary")}</Text>
        <Text style={styles.statText}>{t("health.weight_logs")}: {dashboard.weeklySummary.weightsLogged}</Text>
        <Text style={styles.statText}>{t("health.injections")}: {dashboard.weeklySummary.injectionsLogged}</Text>
        <Text style={styles.statText}>{t("health.side_effects")}: {dashboard.weeklySummary.sideEffectsLogged}</Text>
        <Text style={styles.statText}>{t("health.medication_streak")}: {dashboard.medicationStreakWeeks} {t("health.weeks")}</Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    backgroundColor: "#154734",
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  heroDay: {
    color: "#cdeed9",
    fontSize: 13,
    marginBottom: 6,
  },
  heroMetric: {
    color: "#f3fff8",
    fontSize: 18,
    fontWeight: "700",
  },
  heroSub: {
    color: "#dbf7e7",
    marginTop: 4,
    fontSize: 13,
  },
  ghostBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#2c5b47",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ghostBtnText: {
    color: "#d9efe5",
    fontWeight: "600",
  },
  statText: {
    marginTop: 5,
    color: "#355244",
  },
  listItem: {
    marginTop: 6,
    color: "#304a3f",
  },
  chartWrap: {
    marginTop: 8,
  },
  chartBars: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 130,
    backgroundColor: "#f3f8f5",
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingBottom: 8,
    gap: 4,
  },
  barSlot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  bar: {
    borderRadius: 8,
    backgroundColor: "#2e8a5d",
    width: "100%",
  },
  chartLegend: {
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
});
