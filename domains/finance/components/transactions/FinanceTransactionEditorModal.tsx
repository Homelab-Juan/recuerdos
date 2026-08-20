import { useViewer } from '@/shared/hooks/useViewer';
import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerField } from '@/shared/ui/components/sheets/PickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { TimePickerField } from '@/shared/ui/components/sheets/TimePickerField';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { Camera, Split } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { useSplitItems } from '../../hooks/useSplitTransaction';
import { useAccountForm } from '../../hooks/useAccountForm';
import { useCategoryForm } from '../../hooks/useCategoryForm';
import { useStoreForm } from '../../hooks/useStoreForm';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { useReceiptExtraction } from '../../hooks/useReceiptExtraction';
import { resolveReceiptExtraction } from '../../utils/receiptResolver';
import type { StoreCandidate, CategoryCandidate } from '../../utils/receiptResolver';
import { getReceiptImageProcessor } from '@/lib/ai';
import { devFinanceLog } from '../../devLog';
import { FinanceAmountField } from '../forms/FinanceAmountField';
import { AccountFormModal } from '../forms/AccountFormModal';
import { CategoryFormModal } from '../forms/CategoryFormModal';
import { StoreFormModal } from '../forms/StoreFormModal';
import { TransferAllocator } from './TransferAllocator';
import { FundsSourceSelector } from './FundsSourceSelector';
import { formatFinanceAmount } from '../../utils';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'initial_balance';

const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'initial_balance'];

function getKindLabel(kind: FinanceKindFull): string {
  switch (kind) {
    case 'income':
      return t('finance.kind_income');
    case 'expense':
      return t('finance.kind_expense');
    case 'transfer':
      return t('finance.kind_transfer');
    case 'initial_balance':
      return t('finance.kind_initial_balance');
    default:
      return kind;
  }
}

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
  const { colors } = useTheme();
  const router = useRouter();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;

  // ── Internal forms for inline creation ────────────────────────────
  const accountForm = useAccountForm();
  const categoryForm = useCategoryForm();
  const storeForm = useStoreForm();

  // ── Picker/Form visibility state ──────────────────────────────────
  const [showAccountPicker, setShowAccountPicker] = React.useState(false);
  const [showToAccountPicker, setShowToAccountPicker] = React.useState(false);
  const [showAccountForm, setShowAccountForm] = React.useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = React.useState(false);
  const [showStorePicker, setShowStorePicker] = React.useState(false);
  const [showCategoryForm, setShowCategoryForm] = React.useState(false);
  const [showStoreForm, setShowStoreForm] = React.useState(false);

  // Optimistic extra options injected after creation (before Convex
  // reactively updates the lists).
  const [accountExtraOptions, setAccountExtraOptions] = React.useState<
    { value: Id<'finance_accounts'>; label: string }[]
  >([]);
  const [categoryExtraOptions, setCategoryExtraOptions] = React.useState<
    { value: Id<'finance_categories'>; label: string; depth: number }[]
  >([]);
  const [storeExtraOptions, setStoreExtraOptions] = React.useState<
    { value: Id<'finance_stores'>; label: string }[]
  >([]);

  // Receipt extraction (subtask 09 + 12)
  const receipt = useReceiptExtraction()
  const [storeSuggestion, setStoreSuggestion] = React.useState<string | null>(null)
  const [categorySuggestion, setCategorySuggestion] = React.useState<string | null>(null)

  const pickReceipt = React.useCallback(async (source: 'camera' | 'library') => {
    const { launchCameraAsync, launchImageLibraryAsync } = await import('expo-image-picker')
    const launcher = source === 'camera' ? launchCameraAsync : launchImageLibraryAsync
    const result = await launcher({ mediaTypes: ['images'], quality: 1 })
    if (result.canceled) return
    const pickedUri = result.assets[0].uri
    const processor = await getReceiptImageProcessor()
    const processed = await processor.process(pickedUri)
    await receipt.run(processed.processedUri)
  }, [receipt.run])

  const handleReceiptPress = React.useCallback(() => {
    Alert.alert(t('finance.receipt_scan'), undefined, [
      { text: t('finance.receipt_camera'), onPress: () => pickReceipt('camera') },
      { text: t('finance.receipt_library'), onPress: () => pickReceipt('library') },
      { text: t('common.cancel'), style: 'cancel' },
    ])
  }, [pickReceipt])

  const handleReceiptResolved = React.useCallback(
    ({ extraction, receiptPath, resolution }: {
      extraction: any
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
      setAccountExtraOptions([]);
      setCategoryExtraOptions([]);
      setStoreExtraOptions([]);
      setStoreSuggestion(null);
      setCategorySuggestion(null);
    }
  }, [visible]);

  // Ref to prevent re-opening the picker when the user cancelled the
  // creation form (as opposed to having saved a new entity).
  const accountJustSavedRef = React.useRef(false);
  const categoryJustSavedRef = React.useRef(false);
  const storeJustSavedRef = React.useRef(false);
  const pendingAccountFieldRef = React.useRef<'source' | 'to'>('source');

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

  const categoryBaseOptions = form.parentCategories.map((c) => ({
    value: c.id,
    label: c.name,
    depth: c.depth,
    leadingDotColor: c.color,
  }));
  const storeBaseOptions = form.stores.map((s) => ({ value: s.id, label: s.name }));
  // Merge base + optimistic extra options, deduping by value.
  const mergedCategoryOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of categoryBaseOptions) seen.add(String(o.value));
    const extras = categoryExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...categoryBaseOptions, ...extras];
  }, [categoryBaseOptions, categoryExtraOptions]);
  const mergedStoreOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of storeBaseOptions) seen.add(String(o.value));
    const extras = storeExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...storeBaseOptions, ...extras];
  }, [storeBaseOptions, storeExtraOptions]);

  const selectedCategoryLabel = React.useMemo(() => {
    if (!form.categoryId) return null;
    const found = mergedCategoryOptions.find((o) => o.value === form.categoryId);
    return found?.label ?? null;
  }, [mergedCategoryOptions, form.categoryId]);
  const selectedStoreLabel = React.useMemo(() => {
    if (!form.storeId) return null;
    const found = mergedStoreOptions.find((o) => o.value === form.storeId);
    return found?.label ?? null;
  }, [mergedStoreOptions, form.storeId]);

  const showAccount = form.accounts.length > 0;
  const showCategory = form.kind !== 'initial_balance' && form.kind !== 'transfer';
  const showStore = form.kind !== 'initial_balance' && form.kind !== 'transfer';
  const showToAccount = form.kind === 'transfer' && form.accounts.filter((a) => a.id !== form.accountId).length > 0;
  const showDelete = !!form.editingId;

  // ── Inline creation handlers ──────────────────────────────────────
  const catParentOptions = React.useMemo(
    () => form.parentCategories.map((c) => ({ id: c.id, name: c.name, depth: c.depth, color: c.color })),
    [form.parentCategories],
  );

  const handleAddNewCategory = React.useCallback(() => {
    setShowCategoryPicker(false);
    // Small delay so the picker close animation starts before the form opens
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
      setCategoryExtraOptions((prev) => [
        ...prev,
        { value: item.id as Id<'finance_categories'>, label: item.name, depth: 0 },
      ]);
      form.setCategoryId(item.id as Id<'finance_categories'>);
      setShowCategoryForm(false);
    },
    [form],
  );

  const handleAddNewStore = React.useCallback(() => {
    setShowStorePicker(false);
    requestAnimationFrame(() => setShowStoreForm(true));
  }, []);

  const handleStoreFormClose = React.useCallback(() => {
    setShowStoreForm(false);
    if (!storeJustSavedRef.current) {
      setShowStorePicker(true);
    }
    storeJustSavedRef.current = false;
  }, []);

  const handleStoreSaved = React.useCallback(
    (item: { id: string; name: string }) => {
      storeJustSavedRef.current = true;
      setStoreExtraOptions((prev) => [
        ...prev,
        { value: item.id as Id<'finance_stores'>, label: item.name },
      ]);
      form.setStoreId(item.id as Id<'finance_stores'>);
      setShowStoreForm(false);
    },
    [form],
  );

  const accountBaseOptions = React.useMemo(
    () => form.accounts.map((a) => ({ value: a.id, label: a.name, rightLabel: formatFinanceAmount(a.currentBalance) })),
    [form.accounts],
  );
  const toAccountBaseOptions = React.useMemo(
    () => form.accounts.filter((a) => a.id !== form.accountId).map((a) => ({ value: a.id, label: a.name, rightLabel: formatFinanceAmount(a.currentBalance) })),
    [form.accounts, form.accountId],
  );
  const mergedAccountOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of accountBaseOptions) seen.add(String(o.value));
    const extras = accountExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...accountBaseOptions, ...extras];
  }, [accountBaseOptions, accountExtraOptions]);
  const mergedToAccountOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of toAccountBaseOptions) seen.add(String(o.value));
    const extras = accountExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...toAccountBaseOptions, ...extras];
  }, [toAccountBaseOptions, accountExtraOptions]);
  const selectedAccountLabel = React.useMemo(() => {
    if (!form.accountId) return null;
    const found = mergedAccountOptions.find((o) => o.value === form.accountId);
    return found?.label ?? null;
  }, [mergedAccountOptions, form.accountId]);
  const selectedToAccountLabel = React.useMemo(() => {
    if (!form.toAccountId) return null;
    const found = mergedToAccountOptions.find((o) => o.value === form.toAccountId);
    return found?.label ?? null;
  }, [mergedToAccountOptions, form.toAccountId]);

  const handleAddNewAccount = React.useCallback((field: 'source' | 'to') => {
    pendingAccountFieldRef.current = field;
    if (field === 'source') setShowAccountPicker(false);
    else setShowToAccountPicker(false);
    requestAnimationFrame(() => setShowAccountForm(true));
  }, []);

  const handleAccountFormClose = React.useCallback(() => {
    setShowAccountForm(false);
    if (!accountJustSavedRef.current) {
      const field = pendingAccountFieldRef.current;
      if (field === 'source') setShowAccountPicker(true);
      else setShowToAccountPicker(true);
    }
    accountJustSavedRef.current = false;
  }, []);

  const handleAccountSaved = React.useCallback(
    (item: { id: Id<'finance_accounts'>; name: string }) => {
      accountJustSavedRef.current = true;
      setAccountExtraOptions((prev) => [...prev, { value: item.id, label: item.name }]);
      const field = pendingAccountFieldRef.current;
      if (field === 'source') form.setAccountId(item.id);
      else form.setToAccountId(item.id);
      setShowAccountForm(false);
    },
    [form],
  );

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
        <SheetSection topGap={EDITOR_SECTION_GAP}>
          <View style={styles.amountRow}>
            {!form.editingId && (form.kind === 'expense' || form.kind === 'income') ? (
              <View style={styles.receiptButtonWrapper}>
                {receipt.state.kind === 'extracting' ? (
                  <View style={[styles.iconButton, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    <ActivityIndicator size="small" color={colors.text} />
                  </View>
                ) : (
                  <Pressable
                    onPress={handleReceiptPress}
                    accessibilityLabel={t('finance.receipt_scan')}
                    style={({ pressed }) => [
                      styles.iconButton,
                      { borderColor: colors.border, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Camera size={20} color={colors.primary ?? colors.text} />
                  </Pressable>
                )}
              </View>
            ) : null}
            <View style={styles.amountFieldWrapper}>
              <View style={styles.amountField}>
                <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
              </View>
            </View>
            {showSplitBodyButton ? (
              <View style={styles.splitButtonWrapper}>
                <Pressable
                  onPress={() => {
                    const snapshot = captureSnapshot();
                    if (form.editingId) {
                      onSplit?.({ kind: 'existing', transactionId: form.editingId, snapshot });
                      onClose();
                    } else {
                      onSplit?.({ kind: 'new', snapshot });
                    }
                  }}
                  disabled={form.isSubmitting}
                  accessibilityLabel={t('finance.split_this_transaction')}
                  style={({ pressed }) => [
                    styles.splitButton,
                    { borderColor: colors.border, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Split size={20} color={colors.primary ?? colors.text} />
                </Pressable>
              </View>
            ) : null}
          </View>
        </SheetSection>

        <SheetSection label={t('finance.name').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <Input
            value={form.name}
            onChangeText={form.setName}
            placeholder={t('finance.name')}
            placeholderTextColor={colors.subtext}
          />
        </SheetSection>

        <SheetSection label={t('finance.kind').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <ChipGroup<FinanceKindFull>
            options={ALL_KINDS.filter((kind) => kind !== 'initial_balance' || allowInitialBalance).map((kind) => ({
              value: kind,
              label: getKindLabel(kind),
            }))}
            value={form.kind}
            onChange={(value) => form.setKind(value)}
          />
        </SheetSection>

        {receipt.state.kind === 'needs_model' ? (
          <SheetSection topGap={EDITOR_SECTION_GAP}>
            <Body>{t('finance.receipt_model_missing')}</Body>
            <Button
              label={t('settings.ai_model_go_to_settings')}
              variant="primary"
              onPress={() => router.push('/settings/user')}
            />
          </SheetSection>
        ) : null}
        {receipt.state.kind === 'error' ? (
          <SheetSection topGap={EDITOR_SECTION_GAP}>
            <View style={styles.receiptErrorRow}>
              <Body style={{ color: colors.danger, flex: 1 }}>{receipt.state.message}</Body>
              <Pressable onPress={receipt.reset}>
                <Body style={{ color: colors.primary ?? colors.text }}>{t('common.retry')}</Body>
              </Pressable>
            </View>
          </SheetSection>
        ) : null}

        <SheetSection label={t('finance.day_key').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <DatePickerField
            value={form.dayKey}
            onChange={form.setDayKey}
          />
        </SheetSection>

        <SheetSection label={t('finance.transaction_time').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <TimePickerField
            value={form.transactionTime}
            onChange={form.setTransactionTime}
          />
        </SheetSection>

        {showAccount ? (
          <SheetSection label={t('finance.account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
            <EntityPickerField
              selectedLabel={selectedAccountLabel}
              placeholder={t('finance.select_account')}
              onPress={() => setShowAccountPicker(true)}
              onClear={() => form.setAccountId(undefined)}
            />
          </SheetSection>
        ) : null}

        {showCategory ? (
          <SheetSection label={t('finance.category').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
            <EntityPickerField
              selectedLabel={selectedCategoryLabel}
              placeholder={t('finance.select_category')}
              onPress={() => setShowCategoryPicker(true)}
              onClear={() => { form.setCategoryId(undefined); setCategorySuggestion(null) }}
            />
            {categorySuggestion ? (
              <Body style={{ color: colors.subtext, fontSize: 12, marginTop: 4 }}>
                {t('finance.receipt_category_suggestion', { name: categorySuggestion })}
              </Body>
            ) : null}
          </SheetSection>
        ) : null}

        {showStore ? (
          <SheetSection label={t('finance.store').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
            <EntityPickerField
              selectedLabel={selectedStoreLabel}
              placeholder={t('finance.no_store')}
              onPress={() => setShowStorePicker(true)}
              onClear={() => { form.setStoreId(undefined); setStoreSuggestion(null) }}
            />
            {storeSuggestion ? (
              <Body style={{ color: colors.subtext, fontSize: 12, marginTop: 4 }}>
                {t('finance.receipt_store_suggestion', { name: storeSuggestion })}
              </Body>
            ) : null}
          </SheetSection>
        ) : null}

        {showToAccount ? (
          <SheetSection label={t('finance.to_account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
            <EntityPickerField
              selectedLabel={selectedToAccountLabel}
              placeholder={t('finance.select_account')}
              onPress={() => setShowToAccountPicker(true)}
              onClear={() => form.setToAccountId(undefined)}
            />
          </SheetSection>
        ) : null}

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
                <Body style={{ color: colors.danger, marginTop: 8 }}>{form.insufficientFundsMessage}</Body>
              ) : null}
            </SheetSection>
          )
        })}

        {showCategory ? (
          <PickerSheet<Id<'finance_categories'>>
            visible={showCategoryPicker}
            searchable
            onClose={() => setShowCategoryPicker(false)}
            title={t('finance.category')}
            options={mergedCategoryOptions}
            value={form.categoryId}
            onChange={(value) => { form.setCategoryId(value); setCategorySuggestion(null) }}
            addLabel={`+ ${t('finance.add_category')}`}
            onAddNew={handleAddNewCategory}
          />
        ) : null}

        {showStore ? (
          <PickerSheet<Id<'finance_stores'>>
            visible={showStorePicker}
            searchable
            onClose={() => setShowStorePicker(false)}
            title={t('finance.store')}
            options={mergedStoreOptions}
            value={form.storeId}
            onChange={(value) => { form.setStoreId(value); setStoreSuggestion(null) }}
            addLabel={`+ ${t('finance.add_store')}`}
            onAddNew={handleAddNewStore}
          />
        ) : null}

        {showAccount ? (
          <PickerSheet<Id<'finance_accounts'>>
            visible={showAccountPicker}
            searchable
            onClose={() => setShowAccountPicker(false)}
            title={t('finance.account')}
            options={mergedAccountOptions}
            value={form.accountId}
            onChange={(value) => { form.setAccountId(value); setShowAccountPicker(false); }}
            addLabel={`+ ${t('finance.add_account')}`}
            onAddNew={() => handleAddNewAccount('source')}
          />
        ) : null}

        {showToAccount ? (
          <PickerSheet<Id<'finance_accounts'>>
            visible={showToAccountPicker}
            searchable
            onClose={() => setShowToAccountPicker(false)}
            title={t('finance.to_account')}
            options={mergedToAccountOptions}
            value={form.toAccountId}
            onChange={(value) => { form.setToAccountId(value); setShowToAccountPicker(false); }}
            addLabel={`+ ${t('finance.add_account')}`}
            onAddNew={() => handleAddNewAccount('to')}
          />
        ) : null}

        <AccountFormModal
          visible={showAccountForm}
          onClose={handleAccountFormClose}
          form={accountForm}
          onSaved={handleAccountSaved}
        />

        <CategoryFormModal
          visible={showCategoryForm}
          onClose={handleCategoryFormClose}
          form={categoryForm}
          parentOptions={catParentOptions}
          onSaved={handleCategorySaved}
        />

        <StoreFormModal
          visible={showStoreForm}
          onClose={handleStoreFormClose}
          form={storeForm}
          onSaved={handleStoreSaved}
        />
      </Sheet>
    </>
  );
}

const EDITOR_SECTION_GAP = 14;

const styles = StyleSheet.create({
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    position: 'relative' as const,
    minHeight: 64,
  },
  amountFieldWrapper: {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountField: {},
  splitButtonWrapper: {
    position: 'absolute' as const,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  splitButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptButtonWrapper: {
    position: 'absolute' as const,
    left: 0,
    top: 0,
    bottom: 0,
    alignItems: 'flex-start',
    justifyContent: 'center',
    zIndex: 2,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
