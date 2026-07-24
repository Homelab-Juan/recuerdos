import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

import { t } from "@/i18n";
import { type Id } from "@/lib/convex/queries";
import { Body, Button, Input } from "@/shared/ui/components";
import { EntityPickerField } from "@/shared/ui/components/sheets/EntityPickerField";
import { PickerSheet } from "@/shared/ui/components/sheets/PickerSheet";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import { SheetSection } from "@/shared/ui/components/sheets/SheetSection";
import { useTheme } from "@/shared/ui/theme";
import { Trash2 } from "lucide-react-native";
import React from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useConfirm } from "@/shared/ui/components/sheets/ConfirmDialogProvider";
import { useCategoryForm } from "../../hooks/useCategoryForm";
import { useSplitItems, useSplitTransaction, SplitConflictError } from "../../hooks/useSplitTransaction";
import type { SplitInputItem } from "../../hooks/useSplitTransaction";
import type { CategoryPickerCategory } from "../../types/finance.types";
import { formatFinanceTransactionAmount } from "../../utils";
import { FinanceAmountField } from "../forms/FinanceAmountField";
import { CategoryFormModal } from "../forms/CategoryFormModal";

const MAX_SPLIT_ITEMS = 50;
const AMOUNT_TOLERANCE = 0.005;
const CENTS_TOLERANCE = 1; // half a cent

type EditorLineDraft = {
  key: string;
  amountText: string;
  categoryId: Id<"finance_categories"> | undefined;
  note: string;
};

export type SplitTransactionSheetProps = {
  visible: boolean;
  onClose: () => void;
  parent: {
    id: Id<"finance_transactions">;
    name?: string;
    amount: number;
    accountName: string;
    dayKey: string;
    kind: "expense" | "income";
  };
  parentCategories: CategoryPickerCategory[];
  onConflict: (currentUpdatedAt: number) => void;
  onSaved: () => void;
};

function formatAmountForRemaining(value: number): string {
  return formatFinanceTransactionAmount(Math.abs(value), "expense");
}

function generateLineKey(): string {
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildDraftFromItems(items: { amount: number; categoryId: Id<"finance_categories">; note?: string | null }[]): EditorLineDraft[] {
  return items.map((it) => ({
    key: generateLineKey(),
    amountText: it.amount.toString().replace(".", ","),
    categoryId: it.categoryId,
    note: it.note ?? "",
  }));
}

function buildEmptyDraft(): EditorLineDraft {
  return {
    key: generateLineKey(),
    amountText: "",
    categoryId: undefined,
    note: "",
  };
}

function parseAmountText(text: string): number {
  const cleaned = text.replace(",", ".").trim();
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function distributeRemainder(targets: EditorLineDraft[], remainder: number): EditorLineDraft[] {
  // Largest-remainder method: distribute `remainder` cents across
  // `targets` so the final sum matches `parent.amount` exactly. We
  // apply the cents to the lines that need the largest bump, in
  // stable order.
  if (targets.length === 0 || remainder <= 0) return targets;
  const totalCents = Math.round(remainder * 100);
  const baseCents = Math.floor(totalCents / targets.length);
  const extra = totalCents - baseCents * targets.length;

  return targets.map((line, i) => ({
    ...line,
    amountText: ((baseCents + (i < extra ? 1 : 0)) / 100).toFixed(2).replace(".", ","),
  }));
}

export function SplitTransactionSheet({
  visible,
  onClose,
  parent,
  parentCategories,
  onConflict,
  onSaved,
}: SplitTransactionSheetProps) {
  const { showConfirm } = useConfirm();
  const { colors } = useTheme();

  // ── Inline category creation ──────────────────────────────────────
  const categoryForm = useCategoryForm();
  const categoryBaseOptions = React.useMemo(
    () => parentCategories.map((c) => ({ value: c.id, label: c.name, depth: c.depth, leadingDotColor: c.color })),
    [parentCategories],
  );
  const [categoryExtraOptions, setCategoryExtraOptions] = React.useState<
    { value: Id<'finance_categories'>; label: string; depth: number }[]
  >([]);
  const mergedOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of categoryBaseOptions) seen.add(String(o.value));
    const extras = categoryExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...categoryBaseOptions, ...extras];
  }, [categoryBaseOptions, categoryExtraOptions]);
  const catParentOptions = React.useMemo(
    () => parentCategories.map((c) => ({ id: c.id, name: c.name })),
    [parentCategories],
  );

  // Which draft line's category picker is open. Only one at a time.
  const [pickingLineKey, setPickingLineKey] = React.useState<string | null>(null);
  const pendingLineKeyRef = React.useRef<string | null>(null);
  const [showCategoryForm, setShowCategoryForm] = React.useState(false);
  const categoryJustSavedRef = React.useRef(false);

  const handleAddNewCategory = React.useCallback(() => {
    // Save which line we were picking for, so we can auto-select after creation
    setPickingLineKey((prev) => {
      pendingLineKeyRef.current = prev;
      return null;
    });
    requestAnimationFrame(() => setShowCategoryForm(true));
  }, []);

  const handleCategoryFormClose = React.useCallback(() => {
    setShowCategoryForm(false);
    if (!categoryJustSavedRef.current && pendingLineKeyRef.current) {
      setPickingLineKey(pendingLineKeyRef.current);
    }
    categoryJustSavedRef.current = false;
  }, []);

  const handleCategorySaved = React.useCallback(
    (item: { id: string; name: string }) => {
      categoryJustSavedRef.current = true;
      const newOpt = { value: item.id as Id<'finance_categories'>, label: item.name, depth: 0 };
      setCategoryExtraOptions((prev) => [...prev, newOpt]);
      const lineKey = pendingLineKeyRef.current;
      if (lineKey) {
        setDrafts((prev) =>
          prev.map((d) => (d.key === lineKey ? { ...d, categoryId: item.id as Id<'finance_categories'> } : d)),
        );
      }
      setShowCategoryForm(false);
    },
    [],
  );

  const items = useSplitItems(visible ? parent.id : null);
  const isEditing = (items?.length ?? 0) > 0;
  const { splitTransaction, updateSplitTransaction, unSplitTransaction } = useSplitTransaction();

  const [drafts, setDrafts] = React.useState<EditorLineDraft[]>(() => [buildEmptyDraft(), buildEmptyDraft()]);
  const [parentUpdatedAt, setParentUpdatedAt] = React.useState<number | undefined>(undefined);
  const [error, setError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const lastItemsRef = React.useRef<typeof items>(undefined);

  // When the sheet opens, seed the draft rows from the existing items
  // (edit) or empty lines (new). The seed is keyed on (visible, id, items)
  // so re-opening with new items replaces the draft.
  React.useEffect(() => {
    if (!visible) return;
    if (items === lastItemsRef.current) return;
    lastItemsRef.current = items;
    if (items && items.length > 0) {
      setDrafts(buildDraftFromItems(items));
    } else if (drafts.length === 0 || (drafts.length === 2 && drafts.every((d) => !d.amountText && !d.categoryId))) {
      setDrafts([buildEmptyDraft(), buildEmptyDraft()]);
    }
  }, [items, visible, drafts]);

  const total = React.useMemo(
    () => drafts.reduce((sum, d) => sum + parseAmountText(d.amountText), 0),
    [drafts],
  );
  const remaining = parent.amount - total;
  const remainingCents = Math.abs(Math.round(remaining * 100));
  const isBalanced = remainingCents <= CENTS_TOLERANCE;

  const allAmountsValid = drafts.every((d) => {
    const v = parseAmountText(d.amountText);
    return v > 0 && Number.isFinite(v);
  });
  const allCategoriesSet = drafts.every((d) => Boolean(d.categoryId));
  const canSubmit = isBalanced && allAmountsValid && allCategoriesSet && drafts.length >= 2 && drafts.length <= MAX_SPLIT_ITEMS;

  const updateDraft = (key: string, patch: Partial<EditorLineDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  };

  const addLine = () => {
    if (drafts.length >= MAX_SPLIT_ITEMS) return;
    setDrafts((prev) => [...prev, buildEmptyDraft()]);
  };

  const removeLine = (key: string) => {
    if (drafts.length <= 2) return;
    setDrafts((prev) => prev.filter((d) => d.key !== key));
  };

  const handleAutoDistribute = () => {
    setDrafts((prev) => {
      // First reset every line to 0, then distribute the parent total
      // across N lines. Avoids the "lines have leftover from a prior
      // edit" footgun.
      const zeroed: EditorLineDraft[] = prev.map((d) => ({ ...d, amountText: "" }));
      return distributeRemainder(zeroed, parent.amount);
    });
  };

  const buildPayload = (): SplitInputItem[] =>
    drafts.map((d) => {
      const item: SplitInputItem = {
        amount: parseAmountText(d.amountText),
        categoryId: d.categoryId!,
      };
      if (d.note.trim()) item.note = d.note.trim();
      return item;
    });

  const handleSave = async () => {
    if (!canSubmit) {
      if (drafts.length < 2) setError(t("finance.split_min_lines"));
      else if (drafts.length > MAX_SPLIT_ITEMS) setError(t("finance.split_max_lines").replace("{max}", String(MAX_SPLIT_ITEMS)));
      else if (!isBalanced) setError(t("finance.split_sum_mismatch"));
      else if (!allCategoriesSet) setError(t("finance.split_no_category"));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      const payload = {
        transactionId: parent.id,
        ...(parentUpdatedAt !== undefined ? { expectedParentUpdatedAt: parentUpdatedAt } : {}),
        items: buildPayload(),
      };
      const result = isEditing
        ? await updateSplitTransaction(payload)
        : await splitTransaction(payload);
      setParentUpdatedAt(result.parentUpdatedAt);
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof SplitConflictError) {
        setParentUpdatedAt(e.currentUpdatedAt);
        onConflict(e.currentUpdatedAt);
        setError(t("finance.split_conflict_body"));
      } else if (e instanceof Error) {
        setError(resolveErrorMessage(e));
      } else {
        setError(t("common.error_generic"));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnSplit = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      const restoreCategoryId = items?.[0]?.categoryId;
      const result = await unSplitTransaction({
        transactionId: parent.id,
        ...(restoreCategoryId ? { restoreCategoryId } : {}),
        ...(parentUpdatedAt !== undefined ? { expectedParentUpdatedAt: parentUpdatedAt } : {}),
      });
      setParentUpdatedAt(result.parentUpdatedAt);
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof SplitConflictError) {
        setParentUpdatedAt(e.currentUpdatedAt);
        onConflict(e.currentUpdatedAt);
        setError(t("finance.split_conflict_body"));
      } else if (e instanceof Error) {
        setError(resolveErrorMessage(e));
      } else {
        setError(t("common.error_generic"));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const title = isEditing ? t("finance.edit_split") : t("finance.split_transaction");
  const subtitle = `${parent.accountName} · ${parent.dayKey} · ${formatAmountForRemaining(parent.amount)}`;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="edit"
        title={title}
        subtitle={subtitle}
        error={error}
        footerActions={{
          cancel: { onPress: onClose },
          save: { onPress: () => void handleSave(), label: t("common.save"), disabled: !canSubmit || isSubmitting, loading: isSubmitting },
          ...(isEditing
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t("finance.un_split"),
                      message: t("finance.un_split_confirm"),
                      confirmLabel: t("finance.un_split"),
                      destructive: true,
                      onConfirm: () => void handleUnSplit(),
                    });
                  },
                  label: t("finance.un_split"),
                  disabled: isSubmitting,
                },
              }
            : {}),
        }}
      >
        <SheetSection label={t("finance.amount").toUpperCase()}>
          <Body color="subtext" style={styles.parentAmount}>
            {formatAmountForRemaining(parent.amount)} · {parent.name ?? t("finance.transaction_singular")}
          </Body>
        </SheetSection>

        {drafts.map((d, index) => (
          <SheetSection
            key={d.key}
            label={`${t("finance.amount").toUpperCase()} · ${index + 1}`}
          >
            <FinanceAmountField
              value={d.amountText}
              onChangeText={(text) => updateDraft(d.key, { amountText: text })}
            />
            <EntityPickerField
              selectedLabel={d.categoryId ? (mergedOptions.find((o) => o.value === d.categoryId)?.label ?? null) : null}
              placeholder={t("finance.split_line_category_placeholder")}
              onPress={() => setPickingLineKey(d.key)}
              onClear={() => updateDraft(d.key, { categoryId: undefined })}
            />
            <Input
              value={d.note}
              onChangeText={(text) => updateDraft(d.key, { note: text })}
              placeholder={t("finance.split_line_note_placeholder")}
              placeholderTextColor={colors.subtext}
            />
            {drafts.length > 2 ? (
              <Pressable
                onPress={() => removeLine(d.key)}
                style={({ pressed }) => [styles.deleteLine, { opacity: pressed ? 0.6 : 1 }]}
                accessibilityLabel={t("finance.split_delete_line")}
              >
                <Trash2 size={16} color={colors.danger ?? colors.text} />
                <Body color="danger" style={styles.deleteLineLabel}>
                  {t("finance.split_delete_line")}
                </Body>
              </Pressable>
            ) : null}
          </SheetSection>
        ))}

        <View style={styles.addRow}>
          <Button
            label={t("finance.split_add_line")}
            variant="standard"
            fullWidth={false}
            onPress={addLine}
            disabled={drafts.length >= MAX_SPLIT_ITEMS}
          />
        </View>

        <SheetSection label={t("finance.split_distribute_remaining").toUpperCase()}>
          <View style={styles.remainingRow}>
            <Body
              color={isBalanced ? "success" : "danger"}
              style={styles.remainingLabel}
            >
              {t("finance.split_remaining").replace("{amount}", formatAmountForRemaining(remaining))}
            </Body>
            <Button
              label={t("finance.split_distribute_remaining")}
              variant="standard"
              fullWidth={false}
              onPress={handleAutoDistribute}
              disabled={drafts.length < 2}
            />
          </View>
          {Math.abs(remaining) > AMOUNT_TOLERANCE ? (
            <Body color="subtext" style={styles.helpText}>
              {t("finance.split_sum_mismatch")}
            </Body>
          ) : null}
        </SheetSection>

        <PickerSheet<Id<"finance_categories">>
          visible={pickingLineKey !== null}
          searchable
          onClose={() => setPickingLineKey(null)}
          title={t("finance.category")}
          options={mergedOptions}
          value={drafts.find((d) => d.key === pickingLineKey)?.categoryId}
          onChange={(value) => {
            if (pickingLineKey) updateDraft(pickingLineKey, { categoryId: value });
            setPickingLineKey(null);
          }}
          addLabel={`+ ${t("finance.add_category")}`}
          onAddNew={handleAddNewCategory}
        />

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

const styles = StyleSheet.create({
  parentAmount: {
    textAlign: "center",
    fontSize: 18,
    fontWeight: "600",
  },
  addRow: {
    flexDirection: "row",
    justifyContent: "flex-start",
    marginTop: 4,
  },
  deleteLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "flex-end",
    marginTop: 4,
  },
  deleteLineLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  remainingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  remainingLabel: {
    fontSize: 16,
    fontWeight: "600",
  },
  helpText: {
    marginTop: 4,
    fontSize: 12,
  },
});
