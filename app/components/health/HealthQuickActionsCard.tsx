import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

type ActionKind = "weight" | "injection" | "effects" | "measurements";

type HealthQuickActionsCardProps = {
  onSelectAction: (action: ActionKind) => void;
};

export function HealthQuickActionsCard({ onSelectAction }: HealthQuickActionsCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.quick_actions")}</Text>
      <View style={styles.quickRow}>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("weight")}>
          <Text style={styles.quickBtnText}>{t("health.log_weight")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("injection")}>
          <Text style={styles.quickBtnText}>{t("health.log_injection")}</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.quickRow}>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("effects")}>
          <Text style={styles.quickBtnText}>{t("health.log_side_effects")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.quickBtn} onPress={() => onSelectAction("measurements")}>
          <Text style={styles.quickBtnText}>{t("health.log_measurements")}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  quickRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  quickBtn: {
    flex: 1,
    backgroundColor: "#edf4f0",
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  quickBtnText: {
    color: "#274437",
    fontWeight: "700",
    fontSize: 13,
  },
});
