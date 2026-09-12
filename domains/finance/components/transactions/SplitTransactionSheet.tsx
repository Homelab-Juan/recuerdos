import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

import { t } from "@/i18n";
import { type Id } from "@/lib/convex/queries";
import { Body, Button, Caption, IconButton, Input } from "@/shared/ui/components";
import { DatePickerField } from "@/shared/ui/components/sheets/DatePickerField";
import { EntityPickerField } from "@/shared/ui/components/sheets/EntityPickerField";
import { PickerSheet } from "@/shared/ui/components/sheets/PickerSheet";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import { useTheme } from "@/shared/ui/theme";
import { Plus, Trash2, Wand2 } from "lucide-react-native";
import React from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { useConfirm } from "@/shared/ui/components/sheets/ConfirmDialogProvider";
import { useCategoryForm } from "../../hooks/useCategoryForm";
import { useSplitItems, useSplitTransaction, SplitConflictError } from "../../hooks/useSplitTransaction";
import type { SplitInputItem } from "../../hooks/useSplitTransaction";
import type { CategoryPickerCategory } from "../../types/finance.types";
import { formatFinanceTransactionAmount, formatFinanceAmount } from "../../utils";
import { FinanceAmountField } from "../forms/FinanceAmountField";
import { CategoryFormModal } from "../forms/CategoryFormModal";

const MAX_SPLIT_ITEMS = 50;
const CENTS_TOLERANCE = 1;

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
    mode: 'edit' | 'create';
    id?: Id<"finance_transactions">;
    name?: string;
    amount: number;
    accountName?: string;
    accountId?: Id<"finance_accounts">;
    dayKey: string;
    kind: "expense" | "income";
  };
  parentCategories: CategoryPickerCategory[];
  accounts?: { id: Id<'finance_accounts'>; name: string; currentBalance: number }[];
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
  accounts,
  onConflict,
  onSaved,
}: SplitTransactionSheetProps) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: Trash2 icon color + TextInput placeholderTextColor
  // take string values, not vars; radius tokens are structural, not colors.
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const isCreate = parent.mode === 'create';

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
    () => parentCategories.map((c) => ({ id: c.id, name: c.name, depth: c.depth, color: c.color })),
    [parentCategories],
  );

  const [pickingLineKey, setPickingLineKey] = React.useState<string | null>(null);
  const pendingLineKeyRef = React.useRef<string | null>(null);
  const [showCategoryForm, setShowCategoryForm] = React.useState(false);
  const categoryJustSavedRef = React.useRef(false);

  const handleAddNewCategory = React.useCallback(() => {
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

  const items = useSplitItems(visible && parent.id ? parent.id : null);
  const isEditing = !isCreate && (items?.length ?? 0) > 0;
  const { createTransactionAndSplit, splitTransaction, updateSplitTransaction, unSplitTransaction } = useSplitTransaction();

  // ── Parent editable fields (create mode) ──────────────────────────
  const [parentAmountText, setParentAmountText] = React.useState(() =>
    parent.amount > 0 ? String(Math.abs(parent.amount)).replace('.', ',') : ''
  );
  const [parentAccountId, setParentAccountId] = React.useState<Id<'finance_accounts'> | undefined>(
    isCreate ? parent.accountId : undefined
  );
  const [parentName, setParentName] = React.useState(parent.name ?? '');
  const [parentDayKey, setParentDayKey] = React.useState(parent.dayKey);
  const [showAccountPicker, setShowAccountPicker] = React.useState(false);
  const selectedAccountLabel = React.useMemo(
    () => (isCreate && parentAccountId && accounts
      ? (accounts.find((a) => a.id === parentAccountId)?.name ?? '')
      : parent.accountName ?? ''),
    [isCreate, parentAccountId, accounts, parent.accountName],
  );

  const effectiveAmount = React.useMemo(
    () => (isCreate ? parseAmountText(parentAmountText) : parent.amount),
    [isCreate, parentAmountText, parent.amount],
  );

  const [drafts, setDrafts] = React.useState<EditorLineDraft[]>(() => [buildEmptyDraft(), buildEmptyDraft()]);
  const [parentUpdatedAt, setParentUpdatedAt] = React.useState<number | undefined>(undefined);
  const [error, setError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const lastItemsRef = React.useRef<typeof items>(undefined);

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
  const remaining = effectiveAmount - total;
  const remainingCents = Math.abs(Math.round(remaining * 100));
  const isBalanced = remainingCents <= CENTS_TOLERANCE;

  const allAmountsValid = drafts.every((d) => {
    const v = parseAmountText(d.amountText);
    return v > 0 && Number.isFinite(v);
  });
  const allCategoriesSet = drafts.every((d) => Boolean(d.categoryId));
  const parentFieldsValid = !isCreate || (effectiveAmount > 0 && !!parentAccountId);
  const canSubmit = isBalanced && allAmountsValid && allCategoriesSet && parentFieldsValid && drafts.length >= 2 && drafts.length <= MAX_SPLIT_ITEMS;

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
      const zeroed: EditorLineDraft[] = prev.map((d) => ({ ...d, amountText: "" }));
      return distributeRemainder(zeroed, effectiveAmount);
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
      else if (isCreate && !parentAccountId) setError(t("finance.select_account"));
      else if (isCreate && !(effectiveAmount > 0)) setError(t("finance.validation_account_amount"));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      if (isCreate) {
        const result = await createTransactionAndSplit({
          name: parentName || undefined,
          amount: effectiveAmount,
          accountId: parentAccountId!,
          dayKey: parentDayKey,
          kind: parent.kind,
          items: buildPayload(),
        } as any);
        setParentUpdatedAt(result.parentUpdatedAt);
      } else {
        const payload = {
          transactionId: parent.id as Id<"finance_transactions">,
          ...(parentUpdatedAt !== undefined ? { expectedParentUpdatedAt: parentUpdatedAt } : {}),
          items: buildPayload(),
        };
        const result = isEditing
          ? await updateSplitTransaction(payload)
          : await splitTransaction(payload);
        setParentUpdatedAt(result.parentUpdatedAt);
      }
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
        transactionId: parent.id as Id<"finance_transactions">,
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

  const title = isCreate
    ? t("finance.split_transaction")
    : isEditing ? t("finance.edit_split") : t("finance.split_transaction");
  const subtitle = isCreate
    ? `${parentDayKey} · ${formatAmountForRemaining(effectiveAmount)}`
    : `${selectedAccountLabel} · ${parent.dayKey} · ${formatAmountForRemaining(effectiveAmount)}`;

  const remainingFormatted = formatAmountForRemaining(remaining);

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
        {/* ── Hero: total amount ───────────────────────────────── */}
        <View style={[styles.heroCard, { borderRadius: tokens.radius.lg }]} className="bg-card border-border">
          <Caption style={styles.heroLabel}>{t("finance.split_total_to_distribute")}</Caption>
          {isCreate ? (
            <FinanceAmountField
              value={parentAmountText}
              onChangeText={setParentAmountText}
            />
          ) : (
            <Body style={styles.heroAmount}>
              {formatAmountForRemaining(effectiveAmount)}
            </Body>
          )}
        </View>

        {/* ── Parent fields (create mode) ──────────────────────── */}
        {isCreate ? (
          <View style={styles.parentFieldsContainer}>
            <EntityPickerField
              selectedLabel={selectedAccountLabel}
              placeholder={t("finance.select_account")}
              onPress={() => setShowAccountPicker(true)}
              onClear={() => setParentAccountId(undefined)}
            />
            <Input
              value={parentName}
              onChangeText={setParentName}
              placeholder={t("finance.name")}
              placeholderTextColor={colors.subtext}
            />
            <DatePickerField
              value={parentDayKey}
              onChange={setParentDayKey}
            />
          </View>
        ) : (
          <Body color="subtext" style={styles.editInfo}>
            {selectedAccountLabel} · {parent.dayKey}
          </Body>
        )}

        {/* ── Action bar: remaining + add + distribute ─────────── */}
        <View style={[styles.actionBar, { borderRadius: tokens.radius.md }]} className="border-border bg-input-bg">
          <View style={styles.remainingContainer}>
            <Body
              color={isBalanced && remaining === 0 ? "success" : "danger"}
              style={styles.remainingAmount}
            >
              {t("finance.split_remaining").replace("{amount}", remainingFormatted)}
            </Body>
          </View>
          <View style={styles.actionButtons}>
            <IconButton
              icon={<Plus size={20} />}
              tone="primary"
              onPress={addLine}
              disabled={drafts.length >= MAX_SPLIT_ITEMS}
              accessibilityLabel={t("finance.split_add_line")}
            />
            <IconButton
              icon={<Wand2 size={20} />}
              tone="primary"
              onPress={handleAutoDistribute}
              disabled={drafts.length < 2}
              accessibilityLabel={t("finance.split_distribute_remaining")}
            />
          </View>
        </View>

        {/* ── Draft line cards ─────────────────────────────────── */}
        <View style={styles.linesContainer}>
          {drafts.map((d, index) => (
            <View key={d.key} style={[styles.lineCard, { borderRadius: tokens.radius.md }]} className="border-border bg-card">
              <View style={styles.lineHeader}>
                <Body color="subtext" style={styles.lineNumber}>#{index + 1}</Body>
                {drafts.length > 2 && (
                  <Pressable
                    onPress={() => removeLine(d.key)}
                    hitSlop={8}
                    style={styles.deleteButton}
                    accessibilityLabel={t("finance.split_delete_line")}
                  >
                    <Trash2 size={14} color={colors.danger ?? colors.text} />
                  </Pressable>
                )}
              </View>
              <View style={styles.lineFieldsRow}>
                <View style={[styles.amountInputWrapper, { borderRadius: tokens.radius.md }]} className="border-border bg-input-bg">
                  <TextInput
                    value={d.amountText}
                    onChangeText={(text) => updateDraft(d.key, { amountText: text })}
                    placeholder="0,00"
                    keyboardType="numeric"
                    inputMode="decimal"
                    style={styles.lineAmountInput}
                    className="text-text"
                    placeholderTextColor={colors.subtext}
                  />
                  <Body color="subtext" style={styles.lineCurrencyChar}>€</Body>
                </View>
                <View style={styles.categoryWrapper}>
                  <EntityPickerField
                    selectedLabel={d.categoryId ? (mergedOptions.find((o) => o.value === d.categoryId)?.label ?? null) : null}
                    placeholder={t("finance.split_line_category_placeholder")}
                    onPress={() => setPickingLineKey(d.key)}
                    onClear={() => updateDraft(d.key, { categoryId: undefined })}
                  />
                </View>
              </View>
              <TextInput
                value={d.note}
                onChangeText={(text) => updateDraft(d.key, { note: text })}
                placeholder={t("finance.split_line_note_placeholder")}
                placeholderTextColor={colors.subtext}
                style={[styles.lineNoteInput, { borderRadius: tokens.radius.md }]}
                className="text-text border-border bg-input-bg"
              />
            </View>
          ))}
        </View>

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

        {isCreate && accounts ? (
          <PickerSheet<Id<'finance_accounts'>>
            visible={showAccountPicker}
            searchable
            onClose={() => setShowAccountPicker(false)}
            title={t('finance.account')}
            options={accounts.map((a) => ({ value: a.id, label: a.name, rightLabel: formatFinanceAmount(a.currentBalance) }))}
            value={parentAccountId}
            onChange={(value) => {
              setParentAccountId(value);
              setShowAccountPicker(false);
            }}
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

const styles = StyleSheet.create({
  heroCard: {
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  heroLabel: {
    letterSpacing: 1,
    fontWeight: "700",
    marginBottom: 4,
    opacity: 0.7,
  },
  heroAmount: {
    fontSize: 36,
    fontWeight: "700",
    letterSpacing: -1,
    lineHeight: 44,
  },
  parentFieldsContainer: {
    gap: 10,
  },
  editInfo: {
    fontSize: 14,
    textAlign: "center",
  },
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  remainingContainer: {
    flexShrink: 0,
  },
  remainingAmount: {
    fontSize: 15,
    fontWeight: "700",
  },
  actionButtons: {
    flexDirection: "row",
    gap: 8,
    flexShrink: 0,
  },
  linesContainer: {
    gap: 8,
  },
  lineCard: {
    borderWidth: 1,
    padding: 0,
  },
  lineHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  lineNumber: {
    fontSize: 12,
    fontWeight: "600",
  },
  deleteButton: {
    padding: 4,
  },
  lineFieldsRow: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 10,
    paddingBottom: 6,
  },
  amountInputWrapper: {
    flexDirection: "row",
    alignItems: "center",
    flex: 0.38,
    borderWidth: 1,
    paddingLeft: 8,
    paddingRight: 4,
  },
  lineAmountInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    textAlign: "right",
    paddingVertical: 6,
    paddingHorizontal: 0,
  },
  lineCurrencyChar: {
    fontSize: 14,
    fontWeight: "500",
    marginLeft: 2,
  },
  categoryWrapper: {
    flex: 0.62,
  },
  lineNoteInput: {
    borderWidth: 1,
    fontSize: 13,
    fontWeight: "400",
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginHorizontal: 10,
    marginBottom: 8,
  },
});
