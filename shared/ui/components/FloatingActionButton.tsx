import { Pressable, StyleSheet } from "react-native";
import { Plus } from "lucide-react-native";

import { t } from "@/i18n";
import { useTheme } from "@/shared/ui/theme";
import { shadowWithColor } from "@/shared/ui/theme/shadow";

export type FloatingActionButtonProps = {
  onPress: () => void;
  accessibilityLabel?: string;
};

export function FloatingActionButton({
  onPress,
  accessibilityLabel,
}: FloatingActionButtonProps) {
  // useTheme remainder: Plus icon color prop takes a string value, not a var.
  const { colors } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? t('common.create')}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        shadowWithColor(FAB_SHADOW, colors.shadow),
        {
          backgroundColor: colors.primary,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Plus size={24} color={colors.onPrimary} />
    </Pressable>
  );
}

const FAB_SHADOW = { offsetY: 3, radius: 6, elevation: 6, opacity: 0.18 } as const;

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
});
