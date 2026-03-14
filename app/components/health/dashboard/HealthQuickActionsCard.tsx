import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t } from "../../../../src/i18n";
import { healthSharedStyles as shared } from "../common/styles";

type ActionKind =
  | "weight"
  | "injection"
  | "effects"
  | "measurements"
  | "blood_pressure"
  | "glucose";

type HealthQuickActionsCardProps = {
  onSelectAction: (action: ActionKind) => void;
};

export function HealthQuickActionsCard({ onSelectAction }: HealthQuickActionsCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.quick_actions")}</Text>
      <View style={styles.quickWrap}>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("weight")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_weight")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("injection")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_injection")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("effects")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_side_effects")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("measurements")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_measurements")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("blood_pressure")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_blood_pressure")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("glucose")} activeOpacity={0.85}>
          <Text style={styles.quickBtnText}>{t("health.log_blood_glucose")}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  quickWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  quickBtn: {
    minWidth: "48%",
    flexGrow: 1,
    backgroundColor: "#dfe8e3",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 10,
  },
  quickBtnText: {
    color: "#1f3d31",
    fontWeight: "700",
    fontSize: 14,
    textAlign: "center",
  },
});
