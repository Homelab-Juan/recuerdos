import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Input } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { ChipGroup } from '@/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/ui/components/sheets/DatePickerField';
import { PickerField } from '@/ui/components/sheets/PickerField';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';
import React from 'react';

import { useSplitItems } from '../../hooks/useSplitTransaction';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { devFinanceLog } from '../../devLog';
import { FinanceAmountField } from '../forms/FinanceAmountField';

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

type FinanceTransactionEditorModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseTransactionFormReturn;
  allowInitialBalance?: boolean;
  /**
   * Called when the user taps "Edit split" from inside the editor. The
   * caller is expected to open the SplitTransactionSheet. The editor
   * stays mounted until the caller closes it.
   */
  onEditSplit?: () => void;
};

export function FinanceTransactionEditorModal({
  visible,
  onClose,
  form,
  allowInitialBalance = false,
  onEditSplit,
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
    const success = await form.onSubmit();
    devFinanceLog('modal_submit_result', { success, editingId: form.editingId });
    if (success) {
      devFinanceLog('modal_closing', { reason: 'submit_success' });
      onClose();
    }
  }, [form, onClose]);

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
              onEditSplit?.();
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
        <SheetSection label={t('finance.split_badge').toUpperCase()}>
          <Body>
            {t('finance.split_subtitle').replace(
              '{category}',
              `${items?.length ?? 0} ${t('finance.amount')}`,
            )}
          </Body>
        </SheetSection>
        <SheetSection label={t('finance.amount').toUpperCase()}>
          <FinanceAmountField value={form.amountText} editable={false} onChangeText={form.setAmountText} />
        </SheetSection>
        <SheetSection label={t('finance.name').toUpperCase()}>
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
          onPress={() => onEditSplit?.()}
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
      <SheetSection label={t('finance.amount').toUpperCase()}>
        <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
      </SheetSection>

      <SheetSection label={t('finance.name').toUpperCase()}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder={t('finance.name')}
          placeholderTextColor={colors.subtext}
        />
      </SheetSection>

      <SheetSection label={t('finance.kind').toUpperCase()}>
        <ChipGroup<FinanceKindFull>
          options={ALL_KINDS.filter((kind) => kind !== 'initial_balance' || allowInitialBalance).map((kind) => ({
            value: kind,
            label: getKindLabel(kind),
          }))}
          value={form.kind}
          onChange={(value) => form.setKind(value)}
        />
      </SheetSection>

      <SheetSection label={t('finance.day_key').toUpperCase()}>
        <DatePickerField
          value={form.dayKey}
          onChange={form.setDayKey}
        />
      </SheetSection>

      {showAccount ? (
        <SheetSection label={t('finance.account').toUpperCase()}>
          <PickerField<Id<'finance_accounts'>>
            options={accountOptions}
            value={form.accountId}
            onChange={(value) => form.setAccountId(value as Id<'finance_accounts'> | undefined)}
          />
        </SheetSection>
      ) : null}

      {showCategory ? (
        <SheetSection label={t('finance.category').toUpperCase()}>
          <PickerField<Id<'finance_categories'>>
            options={categoryOptions}
            value={form.categoryId}
            onChange={(value) => form.setCategoryText(value as Id<'finance_categories'> | undefined)}
          />
        </SheetSection>
      ) : null}

      {showStore ? (
        <SheetSection label={t('finance.store').toUpperCase()}>
          <PickerField<Id<'finance_stores'>>
            options={storeOptions}
            value={form.storeId}
            onChange={form.setStoreId}
            placeholder={t('finance.no_store')}
          />
        </SheetSection>
      ) : null}

      {showToAccount ? (
        <SheetSection label={t('finance.to_account').toUpperCase()}>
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
