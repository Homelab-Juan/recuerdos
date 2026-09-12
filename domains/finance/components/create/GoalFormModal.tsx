import { t } from "@/i18n";
import { Input } from "@/shared/ui/components";
import { useTheme } from "@/shared/ui/theme";
import { ChipGroup } from "@/shared/ui/components/sheets/ChipGroup";
import { DatePickerField } from "@/shared/ui/components/sheets/DatePickerField";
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
  // useTheme remainder: Input placeholderTextColor takes a plain color string, not a className.
  const { colors } = useTheme();
  // Emergency-fund goals are a target-only form: the name defaults to a
  // localized string, the pillar is forced to savings, and there is no
  // deadline or monthly-pace concept for this mode.
  const isEmergencyFund = form.purpose === "emergency_fund";

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={
        isEmergencyFund
          ? t("wealth.emergency_fund_create")
          : form.isEditing
            ? t("finance.goals_edit")
            : t("finance.goals_add")
      }
      error={form.error ?? null}
      footerActions={{
        save: {
          onPress: () =>
            void form.handleSubmit().then((ok) => {
              if (ok) {
                onSuccess?.();
                onClose();
              }
            }),
          label: form.isEditing ? t("common.save") : t("common.create"),
          disabled: form.isSubmitting,
        },
      }}
    >
      {!isEmergencyFund && (
        <SheetSection label={t("finance.recurring_name")}>
          <Input
            value={form.name}
            onChangeText={form.setName}
            placeholder={t("finance.goals_title")}
            placeholderTextColor={colors.subtext}
          />
        </SheetSection>
      )}

      {!isEmergencyFund && (
        <SheetSection label={t("finance.pillar")}>
          <ChipGroup<"savings" | "investment">
            options={PILLAR_OPTIONS as unknown as { value: "savings" | "investment"; label: string }[]}
            value={form.pillar}
            onChange={(value) => form.setPillar(value)}
          />
        </SheetSection>
      )}

      <SheetSection label={t("wealth.emergency_fund_target_amount")}>
        <Input
          value={form.targetAmount}
          onChangeText={form.setTargetAmount}
          placeholder={t("finance.goals_target_amount_placeholder")}
          keyboardType="decimal-pad"
        />
      </SheetSection>

      {!isEmergencyFund && (
        <>
          <SheetSection label={t("finance.goals_deadline")}>
            <DatePickerField
              value={form.deadline || undefined}
              onChange={form.setDeadline}
              placeholder={t("finance.goals_deadline_placeholder")}
            />
          </SheetSection>

          <SheetSection label={t("finance.goals_pace")}>
            <Input
              value={form.pace}
              onChangeText={form.setPace}
              placeholder={t("finance.goals_pace_placeholder")}
              keyboardType="decimal-pad"
              hint={t("finance.goals_pace_hint")}
            />
          </SheetSection>
        </>
      )}
    </Sheet>
  );
}
