// Small badge rendered on split child rows. Visual hint that the
// transaction is part of a larger purchase that was split into
// multiple categories.

import { t } from "@/i18n";
import { View, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/shared/ui/theme";

type SplitBadgeProps = {
  count?: number;
  style?: StyleProp<ViewStyle>;
};

export function SplitBadge({ count, style }: SplitBadgeProps) {
  const { colors } = useTheme();
  const label = count && count > 1 ? `${t("finance.split_badge")} · ${count}` : t("finance.split_badge");
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: colors.card, borderColor: colors.border },
        style,
      ]}
      accessibilityLabel={label}
    >
      <View style={[styles.dot, { backgroundColor: colors.text }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: "flex-start",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
  },
});
