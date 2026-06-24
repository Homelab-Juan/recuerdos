import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Input } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { ChipGroup } from '@/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/ui/components/sheets/DatePickerField';
import { PickerField } from '@/ui/components/sheets/PickerField';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';
import { Split } from 'lucide-react-native';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useSplitItems } from '../../hooks/useSplitTransaction';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { devFinanceLog } from '../../devLog';
import { FinanceAmountField } from '../forms/FinanceAmountField';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'initial_balance';

const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'initial_balance'];

// Local copy of the device-time helper used by the "Ahora" chip.
// Kept in sync with the same helper in useTransactionForm.ts
// (no cross-import — both are pure functions of the device clock).
function getCurrentDeviceHHMM(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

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

type FinanceTransactionEditorModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseTransactionFormReturn;
  allowInitialBalance?: boolean;
  /**
   * Called when the user wants to open the split editor for a
   * transaction. The first argument is the transaction id to split:
   * for existing transactions it's `form.editingId`; for a brand-new
   * transaction the editor saves the form first and then passes the
   * freshly created id. The second argument is a snapshot of the
   * form values the user just confirmed — the caller needs it to
   * build the split sheet's parent header (the form is reset right
   * after the save, so reading it from the form afterwards would
   * return the empty initial state).
   *
   * The caller is expected to open the `SplitTransactionSheet`. The
   * editor closes itself once the save succeeds.
   */
  onSplit?: (transactionId: Id<'finance_transactions'>, snapshot: SplitSnapshot) => void;
};

export function FinanceTransactionEditorModal({
  visible,
  onClose,
  form,
  allowInitialBalance = false,
  onSplit,
}: FinanceTransactionEditorModalProps) {
  const { colors } = useTheme();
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

  // "Save and split" — used when the user is creating a brand-new
  // transaction and wants to split it in the same flow. Validates +
  // saves the form via `form.onSubmit`; if the save succeeds, the
  // hook returns the new transaction id and we hand it (plus a
  // snapshot of the form values) to the caller to open the split
  // sheet. If the save fails, the editor stays open with the form's
  // error message.
  const captureSnapshot = React.useCallback((): SplitSnapshot => ({
    name: form.name,
    amountText: form.amountText,
    accountId: form.accountId,
    dayKey: form.dayKey,
    kind: form.kind,
  }), [form.name, form.amountText, form.accountId, form.dayKey, form.kind]);

  const handleSaveAndSplit = React.useCallback(async () => {
    if (!onSplit) return;
    const snapshot = captureSnapshot();
    const newId = await form.onSubmit();
    if (newId) {
      onSplit(newId, snapshot);
      onClose();
    }
  }, [form, onSplit, onClose, captureSnapshot]);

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

  const accountOptions = form.accounts.map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = form.parentCategories.map((c) => ({
    value: c.id,
    label: c.name,
    depth: c.depth,
  }));
  const storeOptions = form.stores.map((s) => ({ value: s.id, label: s.name }));
  const toAccountOptions = form.accounts
    .filter((a) => a.id !== form.accountId)
    .map((a) => ({ value: a.id, label: a.name }));

  const showAccount = accountOptions.length > 0;
  const showCategory = categoryOptions.length > 0 && form.kind !== 'initial_balance';
  const showStore = storeOptions.length > 0;
  const showToAccount = form.kind === 'transfer' && toAccountOptions.length > 0;
  const showDelete = !!form.editingId && form.kind !== 'initial_balance';

  // The split entry point is contextual:
  //  - editing an existing non-split, non-recurring, expense/income:
  //    "Split this transaction" button in the body.
  //  - creating a new expense/income transaction: "Save and split"
  //    button in the body.
  //  - split parent: read-only mode with "Edit split" in the footer.
  const canSplit = !!onSplit && (form.kind === 'expense' || form.kind === 'income');
  const showSplitBodyButton = canSplit && !isSplitParent;
  const showSaveAndSplit = canSplit && !form.editingId;
  const showSplitExisting = canSplit && !!form.editingId && !isSplitParent;

  if (isSplitParent) {
    return (
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="edit"
        title={title}
        error={form.error ?? null}
        footerActions={{
          cancel: { onPress: onClose },
          save: {
            onPress: () => {
              if (form.editingId) onSplit?.(form.editingId, captureSnapshot());
            },
            label: t('finance.edit_split'),
            disabled: form.isSubmitting,
          },
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => void form.handleDelete(),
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
        <Button
          label={t('finance.edit_split')}
          variant="primary"
          fullWidth
          onPress={() => {
            if (form.editingId) onSplit?.(form.editingId, captureSnapshot());
          }}
        />
      </Sheet>
    );
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={title}
      error={form.error ?? null}
      footerActions={{
        cancel: { onPress: onClose },
        save: { onPress: () => void handleSubmit(), label: submitLabel, disabled: form.isSubmitting },
        ...(showDelete
          ? {
              destructive: {
                onPress: () => void form.handleDelete(),
                label: t('common.delete'),
                disabled: form.isSubmitting,
              },
            }
          : {}),
      }}
    >
      <SheetSection label={t('finance.amount').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <View style={styles.amountRow}>
          <View style={styles.amountField}>
            <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
          </View>
          {showSplitBodyButton ? (
            <Pressable
              onPress={() => {
                if (showSaveAndSplit) {
                  void handleSaveAndSplit();
                } else if (form.editingId) {
                  onSplit?.(form.editingId, captureSnapshot());
                  onClose();
                }
              }}
              disabled={form.isSubmitting}
              accessibilityLabel={
                showSaveAndSplit
                  ? t('finance.save_and_split')
                  : t('finance.split_this_transaction')
              }
              style={({ pressed }) => [
                styles.splitButton,
                { borderColor: colors.border, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Split size={20} color={colors.primary ?? colors.text} />
            </Pressable>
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

      <SheetSection label={t('finance.day_key').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <DatePickerField
          value={form.dayKey}
          onChange={form.setDayKey}
        />
      </SheetSection>

      {/*
        Wall-clock time-of-day (HH:mm). Sits right under the day
        picker so the date+time pair reads as a single "when did
        this happen?" control. The hook pre-fills this with the
        current device time, so the most common case (a
        just-happened transaction) needs zero typing. Empty = user
        explicitly cleared the field; the hook then sends `null`
        on update or omits the field on create.
      */}
      <SheetSection label={t('finance.transaction_time').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <View style={styles.timeRow}>
          <View style={styles.timeField}>
            <Input
              value={form.transactionTime}
              onChangeText={form.setTransactionTime}
              placeholder={t('finance.transaction_time_placeholder')}
              placeholderTextColor={colors.subtext}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
            />
          </View>
          {/*
            "Ahora" chip — one tap fills the field with the current
            device time HH:mm. Convenient for the user who's typing
            a transaction that just happened.
          */}
          <Pressable
            onPress={() => form.setTransactionTime(getCurrentDeviceHHMM())}
            disabled={form.isSubmitting}
            accessibilityLabel={t('finance.transaction_time_now')}
            style={({ pressed }) => [
              styles.timeNowButton,
              { borderColor: colors.border, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Body style={{ color: colors.primary, fontWeight: '600' }}>
              {t('finance.transaction_time_now')}
            </Body>
          </Pressable>
        </View>
      </SheetSection>

      {showAccount ? (
        <SheetSection label={t('finance.account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <PickerField<Id<'finance_accounts'>>
            options={accountOptions}
            value={form.accountId}
            onChange={(value) => form.setAccountId(value as Id<'finance_accounts'> | undefined)}
          />
        </SheetSection>
      ) : null}

      {showCategory ? (
        <SheetSection label={t('finance.category').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <PickerField<Id<'finance_categories'>>
            options={categoryOptions}
            value={form.categoryId}
            onChange={(value) => form.setCategoryText(value as Id<'finance_categories'> | undefined)}
          />
        </SheetSection>
      ) : null}

      {showStore ? (
        <SheetSection label={t('finance.store').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <PickerField<Id<'finance_stores'>>
            options={storeOptions}
            value={form.storeId}
            onChange={form.setStoreId}
            placeholder={t('finance.no_store')}
          />
        </SheetSection>
      ) : null}

      {showToAccount ? (
        <SheetSection label={t('finance.to_account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <PickerField<Id<'finance_accounts'>>
            options={toAccountOptions}
            value={form.toAccountId}
            onChange={(value) => form.setToAccountId(value as Id<'finance_accounts'> | undefined)}
          />
        </SheetSection>
      ) : null}
    </Sheet>
  );
}

const EDITOR_SECTION_GAP = 14;

const styles = StyleSheet.create({
  amountRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  amountField: {
    flex: 1,
  },
  splitButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  timeField: {
    flex: 1,
  },
  timeNowButton: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
