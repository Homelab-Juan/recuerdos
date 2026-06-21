import { t } from "@/i18n";
import type { Id } from "@/lib/convex/queries";
import { Body, Input } from "@/ui/components";
import { useTheme } from "@/ui/theme";
import { ChipGroup } from "@/ui/components/sheets/ChipGroup";
import { DatePickerField } from "@/ui/components/sheets/DatePickerField";
import { PickerField } from "@/ui/components/sheets/PickerField";
import { Sheet } from "@/ui/components/sheets/Sheet";
import { SheetSection } from "@/ui/components/sheets/SheetSection";
import React from "react";

import type {
  BudgetRuleFormKind,
  UseBudgetRuleFormReturn,
} from "../../hooks/useBudgetRuleForm";
import type { UseEditBudgetRuleFormReturn } from "../../hooks/useEditBudgetRuleForm";
import type { RecurringFrequency } from "../../hooks/useRecurringForm";

export type BudgetRuleFormModalProps = {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  form: UseBudgetRuleFormReturn | UseEditBudgetRuleFormReturn;
  /**
   * Flattened category tree (depth-first). Each row may carry an
   * optional `depth` (0 = root) so the picker can indent
   * subcategories.
   */
  categories: { id: Id<"finance_categories">; name: string; depth?: number }[];
  mode?: "create" | "edit";
  onArchive?: () => Promise<boolean> | boolean;
};

// The global + flow only offers two recurring options for
// budget rules: monthly (default) and yearly. Weekly is
// intentionally not offered here — it was removed because
// weekly budgets are noisy in the bubble view (4 bubbles per
// category per month) and not a real-world budget rhythm
// (people plan in months or years, not weeks). The engine
// still accepts weekly (legacy rules keep working) and the
// recurrence form (`useRecurringForm`) still offers it, so
// the option isn't gone from the data model — just from
// this particular entry point.
const FREQUENCY_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: "monthly", label: t("finance.frequency_monthly") },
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
  const isEdit = mode === "edit";
  const editForm = isEditForm(form) ? form : null;

  const categoryOptions = React.useMemo(
    () => categories.map((c) => ({ value: c.id, label: c.name, depth: c.depth ?? 0 })),
    [categories],
  );

  const kindOptions = React.useMemo(
    () => [
      { value: "one_month" as const, label: t("finance.budget_kind_one_month") },
      { value: "fixed" as const, label: t("finance.budget_kind_recurring") },
    ],
    [],
  );

  const currentCategoryId =
    "categoryId" in form && form.categoryId ? form.categoryId : undefined;
  const currentKind: BudgetRuleFormKind = form.kind;
  const pillar = "pillar" in form ? form.pillar : undefined;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={isEdit ? t("finance.budget_rules_edit") : t("finance.budget_rules_add_fixed")}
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
          label: isEdit ? t("common.save") : t("common.create"),
          disabled: form.isSubmitting,
        },
        ...(isEdit && onArchive && editForm
          ? {
              destructive: {
                onPress: () => void onArchive(),
                label: t("common.delete"),
                disabled: form.isSubmitting,
              },
            }
          : {}),
      }}
    >
      {categoryOptions.length === 0 ? (
        <SheetSection label={t("finance.budget_rules_choose_category")}>
          <Body color="subtext">{t("finance.budget_rules_no_categories")}</Body>
        </SheetSection>
      ) : isEdit ? (
        <SheetSection label={t("finance.budget_rules_choose_category")}>
          <Body style={{ fontWeight: '600' }}>
            {categoryOptions.find((c) => c.value === currentCategoryId)?.label ?? ''}
          </Body>
        </SheetSection>
      ) : (
        <SheetSection label={t("finance.budget_rules_choose_category")}>
          <PickerField<Id<"finance_categories">>
            options={categoryOptions}
            value={currentCategoryId}
            onChange={(value) => {
              (form as UseBudgetRuleFormReturn).setCategoryId(value as Id<"finance_categories"> | undefined);
            }}
          />
        </SheetSection>
      )}

      <SheetSection label={t("finance.amount")}>
        <Input
          value={form.amount}
          onChangeText={form.setAmount}
          placeholder={t("finance.budget_rules_amount_placeholder")}
          keyboardType="decimal-pad"
        />
      </SheetSection>

      {pillar === "income" || pillar === "expense" ? (
        <SheetSection label={t("finance.budget_kind_label")}>
          <ChipGroup<BudgetRuleFormKind>
            options={kindOptions}
            value={currentKind}
            onChange={(value) => form.setKind(value)}
            selectedTint={colors.primary}
          />
        </SheetSection>
      ) : null}

      {currentKind === "fixed" ? (
        <SheetSection label={t("finance.frequency")}>
          <ChipGroup<RecurringFrequency>
            options={FREQUENCY_OPTIONS}
            value={form.frequency}
            onChange={(value) => form.setFrequency(value)}
            selectedTint={colors.primary}
          />
        </SheetSection>
      ) : null}

      {currentKind === "fixed" && form.frequency === "yearly" && "monthOfYearDayKey" in form ? (
        <SheetSection label={t("finance.month_of_year")}>
          <DatePickerField
            value={form.monthOfYearDayKey}
            onChange={(dayKey) => form.setMonthOfYearDayKey(dayKey)}
            placeholder={t("finance.select_month")}
          />
        </SheetSection>
      ) : null}
    </Sheet>
  );
}
