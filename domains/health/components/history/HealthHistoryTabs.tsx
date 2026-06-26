import { Button } from '@/shared/ui/components';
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
  tabs?: HealthHistoryTab[];
};

export function HealthHistoryTabs({ activeTab, onSelectTab, labels, tabs }: HealthHistoryTabsProps) {
  const visibleTabs: HealthHistoryTab[] = tabs ?? [
    "weights",
    "measurements",
    "constants",
    "injections",
  ];

  return (
    <View className="flex-row flex-wrap gap-2">
      {visibleTabs.map((tab) => {
        const active = tab === activeTab;
        return (
          <Button
              key={tab}
              onPress={() => onSelectTab(tab)}
              label={labels[tab]}
              variant={active ? 'edit' : 'secondary'}
              fullWidth={false}
            />
        );
      })}
    </View>
  );
}
