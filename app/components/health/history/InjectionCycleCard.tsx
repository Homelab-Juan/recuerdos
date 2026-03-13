import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t } from "../../../../src/i18n";

type InjectionCycleCardProps = {
  cycle: {
    injection: {
      _id: string;
      dayKey: string;
      medication: string;
      doseMg: number;
      cycleLength: number;
    };
    dayStatuses: { cycleDay: number; effectsCount: number; reached: boolean }[];
  };
  optionLabel: (domain: "medication" | "effects" | "injection_sites", value: string) => string;
  onPressDay: (injectionEventId: string, cycleDay: number) => void;
  onPressEditCycle: (injectionEventId: string) => void;
  onPressDeleteCycle: (injectionEventId: string) => void;
};

export function InjectionCycleCard({
  cycle,
  optionLabel,
  onPressDay,
  onPressEditCycle,
  onPressDeleteCycle,
}: InjectionCycleCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>{optionLabel("medication", cycle.injection.medication)}</Text>
          <Text style={styles.subtitle}>
            {cycle.injection.doseMg} {t("common.unit_mg")} · {cycle.injection.dayKey}
          </Text>
        </View>
        <View style={styles.actionsCol}>
          <TouchableOpacity
            style={styles.editBtn}
            onPress={() => onPressEditCycle(cycle.injection._id)}
            activeOpacity={0.8}
          >
            <Text style={styles.editText}>{t("common.edit")}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.deleteBtn}
            onPress={() => onPressDeleteCycle(cycle.injection._id)}
            activeOpacity={0.8}
          >
            <Text style={styles.deleteText}>{t("common.delete")}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.dayStrip}>
        {cycle.dayStatuses.map((day) => {
          const hasEffects = day.effectsCount > 0;
          const toneStyle = !day.reached
            ? styles.dayChipFuture
            : hasEffects
              ? styles.dayChipWithEffects
              : styles.dayChipNoEffects;

          return (
            <TouchableOpacity
              key={`${cycle.injection._id}-${day.cycleDay}`}
              style={[styles.dayChip, toneStyle]}
              onPress={() => onPressDay(cycle.injection._id, day.cycleDay)}
              activeOpacity={0.82}
            >
              <Text style={styles.dayChipText}>D{day.cycleDay}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#f8fbf9",
    borderWidth: 1,
    borderColor: "#d2ddd7",
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  headerLeft: {
    flex: 1,
  },
  title: {
    color: "#1f352d",
    fontSize: 15,
    fontWeight: "800",
  },
  subtitle: {
    color: "#4b6b5e",
    fontSize: 12,
    fontWeight: "600",
    marginTop: 2,
  },
  deleteBtn: {
    borderWidth: 1,
    borderColor: "#d7b6b0",
    backgroundColor: "#f8e6e2",
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  actionsCol: {
    gap: 6,
  },
  editBtn: {
    borderWidth: 1,
    borderColor: "#9eb8aa",
    backgroundColor: "#e4ece7",
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  editText: {
    color: "#2d5545",
    fontSize: 12,
    fontWeight: "700",
  },
  deleteText: {
    color: "#8d3f31",
    fontSize: 12,
    fontWeight: "700",
  },
  dayStrip: {
    flexDirection: "row",
    gap: 6,
    flexWrap: "wrap",
  },
  dayChip: {
    minWidth: 38,
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  dayChipNoEffects: {
    backgroundColor: "#e7efe9",
    borderWidth: 1,
    borderColor: "#c8d7cd",
  },
  dayChipWithEffects: {
    backgroundColor: "#f6e7c3",
    borderWidth: 1,
    borderColor: "#ccae63",
  },
  dayChipFuture: {
    backgroundColor: "#f1f4f2",
    borderWidth: 1,
    borderColor: "#d8dfdb",
    opacity: 0.7,
  },
  dayChipText: {
    color: "#29453a",
    fontWeight: "700",
    fontSize: 12,
  },
});
