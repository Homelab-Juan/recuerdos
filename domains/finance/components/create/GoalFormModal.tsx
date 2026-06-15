import { t } from "@/i18n";
import { Body, Button, Input, SharedEditorModal } from "@/ui/components";
import { useTheme } from "@/ui/theme";
import { useMemo } from "react";
import { useWindowDimensions, View } from "react-native";

import type { UseGoalFormReturn } from "../../hooks/useGoalForm";
import { OptionChipGroup } from "../forms/OptionChipGroup";

export type GoalFormModalProps = {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  form: UseGoalFormReturn;
  initialPillar?: "savings" | "investment";
};

const PILLAR_OPTIONS = [
  { value: "savings", label: t("finance.budget_savings") },
  { value: "investment", label: t("finance.budget_investments") },
] as const;

export function GoalFormModal({
  visible,
  onClose,
  onSuccess,
  form,
}: GoalFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  const headerTitle = useMemo(
    () => t("finance.goals_add"),
    [],
  );

  return (
    <SharedEditorModal
      visible={visible}
      title={headerTitle}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      bodyContentContainerStyle={{ gap: 16 }}
      footer={(
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label={t("common.cancel")}
              variant="secondary"
              onPress={onClose}
              fullWidth
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={t("common.create")}
              variant="primary"
              onPress={() =>
                void form.handleSubmit().then((ok) => {
                  if (ok) {
                    if (onSuccess) onSuccess();
                    onClose();
                  }
                })
              }
              disabled={form.isSubmitting}
              fullWidth
            />
          </View>
        </View>
      )}
    >
      <Input
        label={t("finance.recurring_name")}
        value={form.name}
        onChangeText={form.setName}
        placeholder={t("finance.goals_title")}
      />

      <OptionChipGroup
        label={t("finance.pillar")}
        value={form.pillar}
        onChange={(value) => form.setPillar(value as "savings" | "investment")}
        options={PILLAR_OPTIONS as unknown as { value: string; label: string }[]}
        selectedTint={colors.primary}
      />

      <Input
        label={t("finance.goals_target_amount")}
        value={form.targetAmount}
        onChangeText={form.setTargetAmount}
        placeholder="1500"
        keyboardType="decimal-pad"
      />

      <Input
        label={t("finance.goals_deadline")}
        value={form.deadline}
        onChangeText={form.setDeadline}
        placeholder="2026-12-01"
        keyboardType="numbers-and-punctuation"
        hint={t("finance.start_date")}
      />

      <Input
        label={t("finance.goals_pace")}
        value={form.pace}
        onChangeText={form.setPace}
        placeholder="100"
        keyboardType="decimal-pad"
        hint={t("finance.goals_pace_hint")}
      />

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
