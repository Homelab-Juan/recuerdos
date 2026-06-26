import { t } from "@/i18n";
import { Input } from "@/shared/ui/components";
import { useTheme } from "@/shared/ui/theme";
import { ChipGroup } from "@/shared/ui/components/sheets/ChipGroup";
import { FieldRow } from "@/shared/ui/components/sheets/FieldRow";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import { SheetSection } from "@/shared/ui/components/sheets/SheetSection";
import React from "react";

import type { UseGoalFormReturn } from "../../hooks/useGoalForm";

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

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={t("finance.goals_add")}
      error={form.error ?? null}
      footerActions={{
        cancel: { onPress: onClose },
        save: {
          onPress: () =>
            void form.handleSubmit().then((ok) => {
              if (ok) {
                onSuccess?.();
                onClose();
              }
            }),
          label: t("common.create"),
          disabled: form.isSubmitting,
        },
      }}
    >
      <SheetSection label={t("finance.recurring_name")}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder={t("finance.goals_title")}
          placeholderTextColor={colors.subtext}
        />
      </SheetSection>

      <SheetSection label={t("finance.pillar")}>
        <ChipGroup<"savings" | "investment">
          options={PILLAR_OPTIONS as unknown as { value: "savings" | "investment"; label: string }[]}
          value={form.pillar}
          onChange={(value) => form.setPillar(value)}
        />
      </SheetSection>

      <SheetSection label={t("finance.goals_target_amount")}>
        <Input
          value={form.targetAmount}
          onChangeText={form.setTargetAmount}
          placeholder="1500"
          keyboardType="decimal-pad"
        />
      </SheetSection>

      <SheetSection label={t("finance.goals_deadline")}>
        <Input
          value={form.deadline}
          onChangeText={form.setDeadline}
          placeholder="2026-12-01"
          keyboardType="numbers-and-punctuation"
          hint={t("finance.start_date")}
        />
      </SheetSection>

      <SheetSection label={t("finance.goals_pace")}>
        <Input
          value={form.pace}
          onChangeText={form.setPace}
          placeholder="100"
          keyboardType="decimal-pad"
          hint={t("finance.goals_pace_hint")}
        />
      </SheetSection>
    </Sheet>
  );
}
