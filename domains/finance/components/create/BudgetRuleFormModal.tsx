import { t } from "@/i18n";
import type { Id } from "@/lib/convex/queries";
import { Body, Input } from "@/shared/ui/components";
import { useResponsiveLayout, useWideLayout } from "@/shared/hooks";
import { useTheme } from "@/shared/ui/theme";
import { ChipGroup } from "@/shared/ui/components/sheets/ChipGroup";
import { DatePickerField } from "@/shared/ui/components/sheets/DatePickerField";
import { EntityPickerField } from "@/shared/ui/components/sheets/EntityPickerField";
import { PickerSheet } from "@/shared/ui/components/sheets/PickerSheet";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import { SheetSection } from "@/shared/ui/components/sheets/SheetSection";
import { View } from "react-native";
import React from "react";

import { useCategoryForm } from "../../hooks/useCategoryForm";
import { useConfirm } from "@/shared/ui/components/sheets/ConfirmDialogProvider";
import type {
  BudgetRuleFormKind,
  UseBudgetRuleFormReturn,
} from "../../hooks/useBudgetRuleForm";
import type { UseEditBudgetRuleFormReturn } from "../../hooks/useEditBudgetRuleForm";
import type { RecurringFrequency } from "../../hooks/useRecurringForm";
import type { CategoryPickerCategory } from "../../types/finance.types";
import { CategoryFormModal } from "../forms/CategoryFormModal";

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
  categories: CategoryPickerCategory[];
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
  const { showConfirm } = useConfirm();
  // useTheme remainder: ChipGroup selectedTint takes a plain color string, not a className.
  const { colors } = useTheme();
  const isEdit = mode === "edit";
  const editForm = isEditForm(form) ? form : null;

  const categoryOptions = React.useMemo(
    () => categories.map((c) => ({ value: c.id, label: c.name, depth: c.depth ?? 0, leadingDotColor: c.color })),
    [categories],
  );

  // ── Inline category creation ──────────────────────────────────────
  const categoryForm = useCategoryForm();
  const [categoryExtraOptions, setCategoryExtraOptions] = React.useState<
    { value: Id<'finance_categories'>; label: string; depth: number }[]
  >([]);
  const mergedCategoryOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of categoryOptions) seen.add(String(o.value));
    const extras = categoryExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...categoryOptions, ...extras];
  }, [categoryOptions, categoryExtraOptions]);
  const catParentOptions = React.useMemo(
    () => categories.map((c) => ({ id: c.id as Id<'finance_categories'>, name: c.name, depth: c.depth, color: c.color })),
    [categories],
  );

  const currentCategoryId =
    "categoryId" in form && form.categoryId ? form.categoryId : undefined;
  const selectedCategoryLabel = React.useMemo(() => {
    if (!currentCategoryId) return null;
    const found = mergedCategoryOptions.find((o) => o.value === currentCategoryId);
    return found?.label ?? null;
  }, [mergedCategoryOptions, currentCategoryId]);

  const [showCategoryPicker, setShowCategoryPicker] = React.useState(false);
  const [showCategoryForm, setShowCategoryForm] = React.useState(false);
  const categoryJustSavedRef = React.useRef(false);

  const handleAddNewCategory = React.useCallback(() => {
    setShowCategoryPicker(false);
    requestAnimationFrame(() => setShowCategoryForm(true));
  }, []);

  const handleCategoryFormClose = React.useCallback(() => {
    setShowCategoryForm(false);
    if (!categoryJustSavedRef.current) {
      setShowCategoryPicker(true);
    }
    categoryJustSavedRef.current = false;
  }, []);

  const handleCategorySaved = React.useCallback(
    (item: { id: string; name: string }) => {
      categoryJustSavedRef.current = true;
      setCategoryExtraOptions((prev) => [...prev, { value: item.id as Id<'finance_categories'>, label: item.name, depth: 0 }]);
      (form as UseBudgetRuleFormReturn).setCategoryId(item.id as Id<'finance_categories'>);
      setShowCategoryForm(false);
    },
    [form],
  );

  const kindOptions = React.useMemo(
    () => [
      { value: "one_month" as const, label: t("finance.budget_kind_one_month") },
      { value: "fixed" as const, label: t("finance.budget_kind_recurring") },
    ],
    [],
  );

  const currentKind: BudgetRuleFormKind = form.kind;
  const pillar = "pillar" in form ? form.pillar : undefined;

  // FA1 (proposal §7.6): desktop lays the rule form in two columns
  // (category + amount left, schedule fields right); mobile / large-font
  // keep the single stacked column.
  const wide = useWideLayout();
  const { singleColumn } = useResponsiveLayout();
  const isDesktop = wide && !singleColumn;

  const categorySection = isEdit ? (
    <SheetSection label={t("finance.budget_rules_choose_category")}>
      <Body style={{ fontWeight: '600' }}>
        {mergedCategoryOptions.find((c) => c.value === currentCategoryId)?.label ?? ''}
      </Body>
    </SheetSection>
  ) : (
    <SheetSection label={t("finance.budget_rules_choose_category")}>
      <EntityPickerField
        selectedLabel={selectedCategoryLabel}
        placeholder={t("finance.budget_rules_choose_category")}
        onPress={() => setShowCategoryPicker(true)}
        onClear={() => (form as UseBudgetRuleFormReturn).setCategoryId(undefined)}
      />
    </SheetSection>
  );

  const amountSection = (
    <SheetSection label={t("finance.amount")}>
      <Input
        value={form.amount}
        onChangeText={form.setAmount}
        placeholder={t("finance.budget_rules_amount_placeholder")}
        keyboardType="decimal-pad"
      />
    </SheetSection>
  );

  const kindSection = pillar === "income" || pillar === "expense" ? (
    <SheetSection label={t("finance.budget_kind_label")}>
      <ChipGroup<BudgetRuleFormKind>
        options={kindOptions}
        value={currentKind}
        onChange={(value) => form.setKind(value)}
        selectedTint={colors.primary}
      />
    </SheetSection>
  ) : null;

  const frequencySection = currentKind === "fixed" ? (
    <SheetSection label={t("finance.frequency")}>
      <ChipGroup<RecurringFrequency>
        options={FREQUENCY_OPTIONS}
        value={form.frequency}
        onChange={(value) => form.setFrequency(value)}
        selectedTint={colors.primary}
      />
    </SheetSection>
  ) : null;

  const monthOfYearSection =
    currentKind === "fixed" && form.frequency === "yearly" && "monthOfYearDayKey" in form ? (
      <SheetSection label={t("finance.month_of_year")}>
        <DatePickerField
          value={form.monthOfYearDayKey}
          onChange={(dayKey) => form.setMonthOfYearDayKey(dayKey)}
          placeholder={t("finance.select_month")}
        />
      </SheetSection>
    ) : null;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="edit"
        title={isEdit ? t("finance.budget_rules_edit") : t("finance.budget_rules_add_fixed")}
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
            label: isEdit ? t("common.save") : t("common.create"),
            disabled: form.isSubmitting,
          },
          ...(isEdit && onArchive && editForm
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t("finance.delete_budget_rule_title"),
                      message: t("finance.delete_budget_rule_confirm"),
                      confirmLabel: t("common.delete"),
                      destructive: true,
                      onConfirm: () => void onArchive(),
                    });
                  },
                  label: t("common.delete"),
                  disabled: form.isSubmitting,
                },
              }
            : {}),
        }}
      >
        {isDesktop ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 16, paddingRight: 12 }}>
              {categorySection}
              {amountSection}
            </View>
            <View style={{ flex: 1, gap: 16, paddingLeft: 12 }}>
              {kindSection}
              {frequencySection}
              {monthOfYearSection}
            </View>
          </View>
        ) : (
          <>
            {categorySection}
            {amountSection}
            {kindSection}
            {frequencySection}
            {monthOfYearSection}
          </>
        )}

        {!isEdit ? (
          <PickerSheet<Id<"finance_categories">>
            visible={showCategoryPicker}
            searchable
            onClose={() => setShowCategoryPicker(false)}
            title={t("finance.category")}
            options={mergedCategoryOptions}
            value={currentCategoryId}
            onChange={(value) => {
              (form as UseBudgetRuleFormReturn).setCategoryId(value as Id<"finance_categories"> | undefined);
              setShowCategoryPicker(false);
            }}
            addLabel={`+ ${t("finance.add_category")}`}
            onAddNew={handleAddNewCategory}
          />
        ) : null}

        <CategoryFormModal
          visible={showCategoryForm}
          onClose={handleCategoryFormClose}
          form={categoryForm}
          parentOptions={catParentOptions}
          onSaved={handleCategorySaved}
        />
      </Sheet>
    </>
  );
}
