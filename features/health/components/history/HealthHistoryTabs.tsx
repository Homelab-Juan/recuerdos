import { Button } from '@/ui/components';
import React from "react";
import { View } from "react-native";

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
    <View className="flex-row flex-wrap gap-2">
      {tabs.map((tab) => {
        const active = tab === activeTab;
        return (
          <Button
            key={tab}
            onPress={() => onSelectTab(tab)}
            label={labels[tab]}
            variant={active ? 'primary' : 'secondary'}
            fullWidth={false}
          />
        );
      })}
    </View>
  );
}
