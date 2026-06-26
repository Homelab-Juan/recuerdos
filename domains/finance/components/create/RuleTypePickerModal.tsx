import { t } from "@/i18n";
import { Body, Button, SharedEditorModal } from "@/shared/ui/components";
import { useTheme } from "@/shared/ui/theme";
import { useWindowDimensions, Pressable, StyleSheet, View } from "react-native";

import type { CreateKind, CreatePillar } from "../../hooks/useGlobalCreate";

export type RuleTypePickerModalProps = {
  visible: boolean;
  pillar: CreatePillar;
  onClose: () => void;
  onPick: (kind: CreateKind) => void;
};

export function RuleTypePickerModal({
  visible,
  pillar,
  onClose,
  onPick,
}: RuleTypePickerModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);
  void pillar;
  return (
    <SharedEditorModal
      visible={visible}
      title={t("finance.create_choose_type")}
      onClose={onClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      bodyContentContainerStyle={{ gap: 12 }}
      footer={(
        <Button
          label={t("finance.create_cancel")}
          variant="secondary"
          onPress={onClose}
          fullWidth
        />
      )}
    >
      <Pressable
        onPress={() => onPick("fixed")}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.primary,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Body style={styles.title}>{t("finance.create_type_fixed")}</Body>
        <Body color="subtext" style={styles.hint}>
          {t("finance.create_type_fixed_hint")}
        </Body>
      </Pressable>
      <Pressable
        onPress={() => onPick("goal")}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.success,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Body style={styles.title}>{t("finance.create_type_goal")}</Body>
        <Body color="subtext" style={styles.hint}>
          {t("finance.create_type_goal_hint")}
        </Body>
      </Pressable>
      <View />
    </SharedEditorModal>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 2,
    gap: 6,
  },
  title: {
    fontWeight: "700",
    fontSize: 15,
  },
  hint: {
    fontSize: 13,
  },
});
