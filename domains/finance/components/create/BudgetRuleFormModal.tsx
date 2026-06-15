import { t } from "@/i18n";
import type { Id } from "@/lib/convex/queries";
import { Body, Button, Input, SharedEditorModal } from "@/ui/components";
import { useTheme } from "@/ui/theme";
import { useMemo } from "react";
import { useWindowDimensions, View } from "react-native";

import type {
  BudgetRuleFormKind,
  UseBudgetRuleFormReturn,
} from "../../hooks/useBudgetRuleForm";
import type { UseEditBudgetRuleFormReturn } from "../../hooks/useEditBudgetRuleForm";
import type { RecurringFrequency } from "../../hooks/useRecurringForm";
import { OptionChipGroup } from "../forms/OptionChipGroup";

export type BudgetRuleFormModalProps = {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  form: UseBudgetRuleFormReturn | UseEditBudgetRuleFormReturn;
  categories: { id: Id<"finance_categories">; name: string }[];
  mode?: "create" | "edit";
  onArchive?: () => Promise<boolean> | boolean;
};

const FREQUENCY_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: "monthly", label: t("finance.frequency_monthly") },
  { value: "weekly", label: t("finance.frequency_weekly") },
  { value: "yearly", label: t("finance.frequency_yearly") },
];

function isEditForm(
  form: UseBudgetRuleFormReturn | UseEditBudgetRuleFormReturn,
): form is UseEditBudgetRuleFormReturn {
  return "handleArchive" in form;
}

export function BudgetRuleFormModal({
  visible,
  onClose,
  onSuccess,
  form,
  categories,
  mode = "create",
  onArchive,
}: BudgetRuleFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const isEdit = mode === "edit";
  const editForm = isEditForm(form) ? form : null;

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

  const currentCategoryId =
    "categoryId" in form && form.categoryId ? form.categoryId : undefined;
  const currentKind: BudgetRuleFormKind = form.kind;

  const pillar = "pillar" in form ? form.pillar : undefined;

  return (
    <SharedEditorModal
      visible={visible}
      title={
        isEdit
          ? t("finance.budget_rules_edit")
          : t("finance.budget_rules_add_fixed")
      }
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      bodyContentContainerStyle={{ gap: 16 }}
      footer={(
        <View style={{ flexDirection: "row", gap: 10 }}>
          {isEdit && onArchive ? (
            <View style={{ flex: 1 }}>
              <Button
                label={t("common.delete")}
                variant="secondary"
                onPress={async () => {
                  const ok = await onArchive();
                  if (ok) onClose();
                }}
                fullWidth
              />
            </View>
          ) : null}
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
              label={isEdit ? t("common.save") : t("common.create")}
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
      ) : isEdit ? (
        <View style={{ gap: 4 }}>
          <Body color="subtext" style={{ letterSpacing: 1, fontWeight: '700', fontSize: 13 }}>
            {t("finance.budget_rules_choose_category")}
          </Body>
          <Body style={{ fontWeight: '600' }}>
            {categoryOptions.find((c) => c.value === currentCategoryId)?.label ?? ''}
          </Body>
        </View>
      ) : (
        <OptionChipGroup
          label={t("finance.budget_rules_choose_category")}
          value={currentCategoryId ?? ""}
          onChange={(value) => {
            (form as UseBudgetRuleFormReturn).setCategoryId(
              value as Id<"finance_categories">,
            );
          }}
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

      {(pillar === "income" || pillar === "expense") ? (
        <OptionChipGroup
          label={t("finance.budget_kind_label")}
          value={currentKind}
          onChange={(value) => form.setKind(value as BudgetRuleFormKind)}
          options={kindOptions}
          selectedTint={colors.primary}
        />
      ) : null}

      {currentKind === "fixed" ? (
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
