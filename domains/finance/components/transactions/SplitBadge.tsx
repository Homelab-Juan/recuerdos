import { t } from "@/i18n";
import { Caption } from "@/shared/ui/components/Typography";
import { useTheme } from "@/shared/ui/theme";
import React from "react";
import { View } from "react-native";

type SplitBadgeProps = {
  count?: number;
};

export function SplitBadge({ count }: SplitBadgeProps) {
  const { colors, tokens } = useTheme();
  const label = count && count > 1
    ? `${t("finance.split_badge")} · ${count}`
    : t("finance.split_badge");

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: colors.primarySoft,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: tokens.radius.xl,
        paddingHorizontal: 8,
        paddingVertical: 2,
        alignSelf: "flex-start",
        gap: 4,
      }}
      accessibilityLabel={label}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: colors.primary,
        }}
      />
      <Caption style={{ fontWeight: "700" }}>{label}</Caption>
    </View>
  );
}
