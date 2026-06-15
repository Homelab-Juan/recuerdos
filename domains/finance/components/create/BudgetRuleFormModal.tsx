import { t } from "@/i18n";
import type { Id } from "@/lib/convex/queries";
import { Body, Button, Input, SharedEditorModal } from "@/ui/components";
import { useTheme } from "@/ui/theme";
import { useMemo } from "react";
import { useWindowDimensions, View } from "react-native";

import type { UseBudgetRuleFormReturn } from "../../hooks/useBudgetRuleForm";
import type { RecurringFrequency } from "../../hooks/useRecurringForm";
import { OptionChipGroup } from "../forms/OptionChipGroup";

export type BudgetRuleFormModalProps = {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  form: UseBudgetRuleFormReturn;
  categories: { id: Id<"finance_categories">; name: string }[];
};

const FREQUENCY_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: "monthly", label: t("finance.frequency_monthly") },
  { value: "weekly", label: t("finance.frequency_weekly") },
  { value: "yearly", label: t("finance.frequency_yearly") },
];

export function BudgetRuleFormModal({
  visible,
  onClose,
  onSuccess,
  form,
  categories,
}: BudgetRuleFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.id, label: c.name })),
    [categories],
  );

  const kindOptions = useMemo(
    () => [
      { value: "one_month", label: t("finance.budget_kind_one_month") },
      { value: "fixed", label: t("finance.budget_kind_recurring") },
    ],
    [],
  );

  return (
    <SharedEditorModal
      visible={visible}
      title={t("finance.budget_rules_add_fixed")}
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
      {categoryOptions.length === 0 ? (
        <Body color="subtext">{t("finance.budget_rules_no_categories")}</Body>
      ) : (
        <OptionChipGroup
          label={t("finance.budget_rules_choose_category")}
          value={form.categoryId ?? ""}
          onChange={(value) => form.setCategoryId(value as Id<"finance_categories">)}
          options={categoryOptions}
          showChevron
        />
      )}

      <Input
        label={t("finance.amount")}
        value={form.amount}
        onChangeText={form.setAmount}
        placeholder={t("finance.budget_rules_amount_placeholder")}
        keyboardType="decimal-pad"
      />

      {form.pillar === "income" || form.pillar === "expense" ? (
        <OptionChipGroup
          label={t("finance.budget_kind_label")}
          value={form.kind}
          onChange={(value) => form.setKind(value as "fixed" | "one_month")}
          options={kindOptions}
          selectedTint={colors.primary}
        />
      ) : null}

      {form.kind === "fixed" ? (
        <OptionChipGroup
          label={t("finance.frequency")}
          value={form.frequency}
          onChange={(value) => form.setFrequency(value as RecurringFrequency)}
          options={FREQUENCY_OPTIONS.filter((o) => o.value !== ("biweekly" as RecurringFrequency))}
          selectedTint={colors.primary}
        />
      ) : null}

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
