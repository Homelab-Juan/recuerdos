import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

type HealthHistoryTab =
  | "weights"
  | "measurements"
  | "constants"
  | "injections";

type HealthHistoryTabsProps = {
  activeTab: HealthHistoryTab;
  onSelectTab: (tab: HealthHistoryTab) => void;
  labels: Record<HealthHistoryTab, string>;
};

export function HealthHistoryTabs({ activeTab, onSelectTab, labels }: HealthHistoryTabsProps) {
  const tabs: HealthHistoryTab[] = [
    "weights",
    "measurements",
    "constants",
    "injections",
  ];

  return (
    <View style={styles.wrap}>
      {tabs.map((tab) => {
        const active = tab === activeTab;
        return (
          <TouchableOpacity
            key={tab}
            style={[styles.btn, active && styles.btnActive]}
            activeOpacity={0.85}
            onPress={() => onSelectTab(tab)}
          >
            <Text style={[styles.btnText, active && styles.btnTextActive]}>{labels[tab]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  btn: {
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#ecf2ee",
    borderWidth: 1,
    borderColor: "#d1ddd5",
  },
  btnActive: {
    backgroundColor: "#1f6d4a",
    borderColor: "#1f6d4a",
  },
  btnText: {
    color: "#2b4b3d",
    fontSize: 13,
    fontWeight: "700",
  },
  btnTextActive: {
    color: "#f0fff6",
  },
});
