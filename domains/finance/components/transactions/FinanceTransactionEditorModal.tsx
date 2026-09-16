import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { USER_SETTINGS_ROUTE } from '@/components/layout/navigationDestinations';
import { Body, Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import React, { useCallback, useEffect, useState } from 'react';

import { useSplitItems } from '../../hooks/useSplitTransaction';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { useReceiptExtraction } from '../../hooks/useReceiptExtraction';
import type { ReceiptExtraction } from '../../types/receiptExtraction';
import { ReceiptSection } from './ReceiptSection';
import { resolveReceiptExtraction } from '../../utils/receiptResolver';
import { devFinanceLog } from '../../devLog';
import { TransferAllocator } from './TransferAllocator';
import { FundsSourceSelector } from './FundsSourceSelector';
import { AccountPickerSection } from './AccountPickerSection';
import { CategoryStorePicker } from './CategoryStorePicker';
import { TransactionFormFields } from './TransactionFormFields';
import { FormSection } from '@/shared/ui/components/sheets/FormSection';
import { FinanceAmountField } from '../forms/FinanceAmountField';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'initial_balance';

type SplitSnapshot = {
  name: string;
  amountText: string;
  accountId: Id<'finance_accounts'> | undefined;
  dayKey: string;
  kind: FinanceKindFull;
};

type SplitOpenParams =
  | { kind: 'existing'; transactionId: Id<'finance_transactions'>; snapshot: SplitSnapshot }
  | { kind: 'new'; snapshot: SplitSnapshot };

type FinanceTransactionEditorModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseTransactionFormReturn;
  allowInitialBalance?: boolean;
  /**
   * Called when the user wants to open the split editor.
   * - For existing transactions: `{ kind: 'existing', transactionId, snapshot }`
   * - For new transactions: `{ kind: 'new', snapshot }` — the parent is not
   *   created yet; the split sheet handles creation on save.
   * The caller is expected to open the `SplitTransactionSheet`.
   */
  onSplit?: (params: SplitOpenParams) => void;
};

export function FinanceTransactionEditorModal({
  visible,
  onClose,
  form,
  allowInitialBalance = false,
  onSplit,
}: FinanceTransactionEditorModalProps) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: Input placeholderTextColor takes a string value,
  // not a var.
  const { colors } = useTheme();
  const router = useRouter();
  // Receipt extraction (subtask 09 + 12)
  const receipt = useReceiptExtraction()
  const [storeSuggestion, setStoreSuggestion] = React.useState<string | null>(null)
  const [categorySuggestion, setCategorySuggestion] = React.useState<string | null>(null)

  // FA2 (proposal §7.1): section open state — Básico / Cuentas /
  // Clasificación / Avanzado. Narrow viewports start with only
  // Básico open; desktop / large-font mode show every section
  // (FormSection ignores `open` there).
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    basico: true,
    cuentas: false,
    clasificacion: false,
    avanzado: false,
  });
  useEffect(() => {
    if (visible) {
      setOpenSections({ basico: true, cuentas: false, clasificacion: false, avanzado: false });
    }
  }, [visible]);
  const toggleSection = useCallback(
    (id: string) => setOpenSections((s) => ({ ...s, [id]: !s[id] })),
    [],
  );

  const handleReceiptResolved = React.useCallback(
    ({ extraction, receiptPath, resolution }: {
      extraction: ReceiptExtraction
      receiptPath: string
      resolution: ReturnType<typeof resolveReceiptExtraction>
    }) => {
      if (extraction.merchantName) form.setName(extraction.merchantName)
      form.setAmountText(String(extraction.amount))
      if (extraction.date) form.setDayKey(extraction.date)
      if (extraction.time) form.setTransactionTime(extraction.time)
      if (extraction.transactionType) form.setKind(extraction.transactionType)
      form.setReceiptPath(receiptPath)

      if (resolution.store.storeId) {
        form.setStoreId(resolution.store.storeId)
        setStoreSuggestion(null)
      } else if (resolution.store.suggestedStoreName) {
        setStoreSuggestion(resolution.store.suggestedStoreName)
      }

      if (resolution.category.categoryId) {
        form.setCategoryId(resolution.category.categoryId)
        setCategorySuggestion(null)
      } else if (resolution.category.suggestedCategoryName) {
        setCategorySuggestion(resolution.category.suggestedCategoryName)
      }
    },
    [form],
  )

  // When receipt extraction completes, populate the form
  React.useEffect(() => {
    if (receipt.state.kind === 'done') {
      const resolution = resolveReceiptExtraction(receipt.state.extraction, form.stores, form.parentCategories)
      handleReceiptResolved({
        extraction: receipt.state.extraction,
        receiptPath: receipt.state.receiptPath,
        resolution,
      })
      receipt.reset()
    }
  }, [receipt.state, form.stores, form.parentCategories, handleReceiptResolved, receipt.reset])

  // Reset receipt state when the editor modal reopens
  React.useEffect(() => {
    if (visible) {
      receipt.reset()
    }
  }, [visible, receipt.reset])

  // Reset extra options when the editor modal reopens so stale
  // optimistic entries don't accumulate across editing sessions.
  React.useEffect(() => {
    if (visible) {
      setStoreSuggestion(null);
      setCategorySuggestion(null);
    }
  }, [visible]);

  // The editor always edits the parent transaction. When the parent
  // has split children, we switch the modal to a read-only mode that
  // shows the parent info and an "Edit split" link to open the
  // SplitTransactionSheet. The list path ensures the user can only
  // tap into the editor through a child row, so `editingId` is the
  // parent's id.
  const items = useSplitItems(visible && form.editingId ? form.editingId : null);
  const isSplitParent = !!form.editingId && (items?.length ?? 0) > 0;

  const title = form.editingId ? t('finance.edit_transaction') : t('finance.add_transaction');
  const submitLabel = form.editingId ? t('common.save') : t('finance.save_transaction');

  const handleSubmit = React.useCallback(async () => {
    devFinanceLog('modal_submit_clicked', { editingId: form.editingId, kind: form.kind, amountText: form.amountText });
    const transactionId = await form.onSubmit();
    devFinanceLog('modal_submit_result', { transactionId, editingId: form.editingId });
    if (transactionId) {
      devFinanceLog('modal_closing', { reason: 'submit_success' });
      onClose();
    }
  }, [form, onClose]);

  const captureSnapshot = React.useCallback((): SplitSnapshot => ({
    name: form.name,
    amountText: form.amountText,
    accountId: form.accountId,
    dayKey: form.dayKey,
    kind: form.kind,
  }), [form.name, form.amountText, form.accountId, form.dayKey, form.kind]);

  React.useEffect(() => {
    if (visible) {
      devFinanceLog('modal_opened', {
        editingId: form.editingId,
        amountText: form.amountText,
        amountTextType: typeof form.amountText,
        kind: form.kind,
        dayKey: form.dayKey,
      });
    }
  }, [visible, form.editingId, form.amountText, form.kind, form.dayKey]);

  const showDelete = !!form.editingId;


  const canSplit = !!onSplit && (form.kind === 'expense' || form.kind === 'income');
  const showSplitBodyButton = canSplit && !isSplitParent;

  if (isSplitParent) {
    return (
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="edit"
        title={title}
        error={form.error ?? null}
        footerActions={{
          save: {
            onPress: () => {
              if (form.editingId) onSplit?.({ kind: 'existing', transactionId: form.editingId, snapshot: captureSnapshot() });
            },
            label: t('finance.edit_split'),
            disabled: form.isSubmitting,
          },
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t('finance.delete_transaction_title'),
                      message: t('finance.delete_transaction_confirm'),
                      confirmLabel: t('finance.delete_transaction_action'),
                      destructive: true,
                      onConfirm: () => void form.handleDelete(),
                    });
                  },
                  label: t('common.delete'),
                  disabled: form.isSubmitting,
                },
              }
            : {}),
        }}
      >
        <SheetSection label={t('finance.split_badge').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <Body>
            {t('finance.split_subtitle').replace(
              '{category}',
              `${items?.length ?? 0} ${t('finance.amount')}`,
            )}
          </Body>
        </SheetSection>
        <SheetSection label={t('finance.amount').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <FinanceAmountField value={form.amountText} editable={false} onChangeText={form.setAmountText} />
        </SheetSection>
        <SheetSection label={t('finance.name').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <Input
            value={form.name}
            editable={false}
            onChangeText={form.setName}
            placeholder={t('finance.name')}
            placeholderTextColor={colors.subtext}
          />
        </SheetSection>
      </Sheet>
    );
  }

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="edit"
        title={title}
        error={form.error ?? null}
        footerActions={{
          save: { onPress: () => void handleSubmit(), label: submitLabel, disabled: form.isSubmitting || form.hasInsufficientFunds },
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t('finance.delete_transaction_title'),
                      message: t('finance.delete_transaction_confirm'),
                      confirmLabel: t('finance.delete_transaction_action'),
                      destructive: true,
                      onConfirm: () => void form.handleDelete(),
                    });
                  },
                  label: t('common.delete'),
                  disabled: form.isSubmitting,
                },
              }
            : {}),
        }}
      >
        {/* FA2 (proposal §7.1): sectioned editor — Básico / Cuentas /
            Clasificación / Avanzado. Narrow viewports: only Básico
            starts open; desktop / large-font mode show every section.
            The split button stays in the amount row (it is part of
            that field's design); the allocation sections are the
            Avanzado content. */}
        <FormSection
          id="basico"
          label={t('finance.form_section_basico')}
          open={openSections.basico}
          onToggle={toggleSection}
        >
          <TransactionFormFields
            form={form}
            allowInitialBalance={allowInitialBalance}
            receiptCapture={!form.editingId && (form.kind === 'expense' || form.kind === 'income') ? <ReceiptSection state={receipt.state} onRun={receipt.run} onReset={receipt.reset} onGoToSettings={() => router.push(USER_SETTINGS_ROUTE)} slot="capture" /> : null}
            receiptStatus={receipt.state.kind === 'needs_model' || receipt.state.kind === 'error' ? <SheetSection topGap={EDITOR_SECTION_GAP}><ReceiptSection state={receipt.state} onRun={receipt.run} onReset={receipt.reset} onGoToSettings={() => router.push(USER_SETTINGS_ROUTE)} slot="status" /></SheetSection> : null}
            showSplitBodyButton={showSplitBodyButton}
            onSplitPress={() => {
              const snapshot = captureSnapshot();
              if (form.editingId) {
                onSplit?.({ kind: 'existing', transactionId: form.editingId, snapshot });
                onClose();
              } else {
                onSplit?.({ kind: 'new', snapshot });
              }
            }}
          />
        </FormSection>

        <AccountPickerSection form={form} visible={visible}>
          {({ sourceAccount, toAccount }) => (
            <>
              {(sourceAccount || toAccount) ? (
                <FormSection
                  id="cuentas"
                  label={t('finance.form_section_cuentas')}
                  open={openSections.cuentas}
                  onToggle={toggleSection}
                  topGap={16}
                >
                  {sourceAccount}
                  {toAccount}
                </FormSection>
              ) : null}

              <FormSection
                id="clasificacion"
                label={t('finance.form_section_clasificacion')}
                open={openSections.clasificacion}
                onToggle={toggleSection}
                topGap={16}
              >
                <CategoryStorePicker
                  form={form}
                  visible={visible}
                  receipt={receipt}
                  categorySuggestion={categorySuggestion}
                  storeSuggestion={storeSuggestion}
                  onCategorySuggestionChange={setCategorySuggestion}
                  onStoreSuggestionChange={setStoreSuggestion}
                  onGoToSettings={() => router.push(USER_SETTINGS_ROUTE)}
                />
              </FormSection>
            </>
          )}
        </AccountPickerSection>

        {form.allocationSections.length > 0 ? (
          <FormSection
            id="avanzado"
            label={t('finance.form_section_avanzado')}
            open={openSections.avanzado}
            onToggle={toggleSection}
            topGap={16}
          >
            {form.allocationSections.map((section) => {
              const sectionLines = form.allocations.filter((line) => line.pillar === section.pillar && (section.direction === 'deposit' ? line.amount >= 0 : line.amount < 0))
              return (
                <SheetSection key={`${section.direction}:${section.pillar}`} label={t(section.direction === 'deposit' ? 'finance.allocation_title' : 'finance.funds_source_title').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
                  {section.direction === 'deposit' ? (
                    <TransferAllocator
                      pillar={section.pillar}
                      transactionAmount={Number.parseFloat(form.amountText.replace(',', '.')) || 0}
                      initialLines={sectionLines}
                      onChange={(lines) => form.setSectionAllocations({ direction: 'deposit', pillar: section.pillar }, lines)}
                    />
                  ) : (
                    <FundsSourceSelector
                      pillar={section.pillar}
                      transactionAmount={Number.parseFloat(form.amountText.replace(',', '.')) || 0}
                      initialLines={sectionLines}
                      onChange={(lines) => form.setSectionAllocations({ direction: 'withdrawal', pillar: section.pillar }, lines)}
                    />
                  )}
                  {section.direction === 'withdrawal' && form.insufficientFundsMessage ? (
                    <Body color="danger" style={{ marginTop: 8 }}>{form.insufficientFundsMessage}</Body>
                  ) : null}
                </SheetSection>
              )
            })}
          </FormSection>
        ) : null}

      </Sheet>
    </>
  );
}

const EDITOR_SECTION_GAP = 14;
