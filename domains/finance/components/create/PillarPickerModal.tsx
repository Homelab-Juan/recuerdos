import { t } from "@/i18n";
import { Body, SharedEditorModal } from "@/shared/ui/components";
import { useWindowDimensions, Pressable, StyleSheet, View } from "react-native";

import type { CreatePillar } from "../../hooks/useGlobalCreate";

export type PillarPickerModalProps = {
  visible: boolean;
  onClose: () => void;
  onPick: (pillar: CreatePillar) => void;
};

const PILLARS: readonly {
  id: CreatePillar;
  label: string;
  color: string;
  emoji: string;
}[] = [
  { id: "income", label: t("finance.income"), color: "#22C55E", emoji: "📥" },
  { id: "expense", label: t("finance.expense"), color: "#EF4444", emoji: "📤" },
  { id: "savings", label: t("finance.budget_savings"), color: "#3B82F6", emoji: "🐷" },
  { id: "investment", label: t("finance.budget_investments"), color: "#F59E0B", emoji: "📈" },
];

export function PillarPickerModal({
  visible,
  onClose,
  onPick,
}: PillarPickerModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);
  return (
    <SharedEditorModal
      visible={visible}
      title={t("finance.create_choose_pillar")}
      onClose={onClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      bodyContentContainerStyle={{ gap: 12 }}
    >
      <View style={styles.grid}>
        {PILLARS.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => onPick(p.id)}
            className="bg-card"
            style={({ pressed }) => [
              styles.card,
              {
                // Theme-stable pillar palette (theming.md §5 Option D):
                // intentionally identical across themes, kept as data.
                borderColor: p.color,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Body style={styles.emoji}>{p.emoji}</Body>
            <Body style={styles.label}>
              {p.label}
            </Body>
          </Pressable>
        ))}
      </View>
    </SharedEditorModal>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  card: {
    flexBasis: "47%",
    flexGrow: 1,
    minWidth: 130,
    padding: 18,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: "center",
    gap: 8,
  },
  emoji: {
    fontSize: 36,
  },
  label: {
    fontWeight: "700",
    fontSize: 15,
  },
});
