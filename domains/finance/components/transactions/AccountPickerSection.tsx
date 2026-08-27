import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import React from 'react';

import { useAccountForm } from '../../hooks/useAccountForm';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { AccountFormModal } from '../forms/AccountFormModal';
import { formatFinanceAmount } from '../../utils';

type AccountPickerSectionProps = {
  form: UseTransactionFormReturn;
  visible: boolean;
  children: (slots: {
    sourceAccount: React.ReactNode;
    toAccount: React.ReactNode;
  }) => React.ReactNode;
};

const EDITOR_SECTION_GAP = 14;

export function AccountPickerSection({ form, visible, children }: AccountPickerSectionProps) {
  const accountForm = useAccountForm();
  const [showAccountPicker, setShowAccountPicker] = React.useState(false);
  const [showToAccountPicker, setShowToAccountPicker] = React.useState(false);
  const [showAccountForm, setShowAccountForm] = React.useState(false);
  const [accountExtraOptions, setAccountExtraOptions] = React.useState<
    { value: Id<'finance_accounts'>; label: string }[]
  >([]);
  const accountJustSavedRef = React.useRef(false);
  const pendingAccountFieldRef = React.useRef<'source' | 'to'>('source');

  React.useEffect(() => {
    // Reset optimistic entries for each editor session.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (visible) setAccountExtraOptions([]);
  }, [visible]);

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
    for (const option of accountBaseOptions) seen.add(String(option.value));
    return [...accountBaseOptions, ...accountExtraOptions.filter((option) => !seen.has(String(option.value)))];
  }, [accountBaseOptions, accountExtraOptions]);
  const mergedToAccountOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const option of toAccountBaseOptions) seen.add(String(option.value));
    return [...toAccountBaseOptions, ...accountExtraOptions.filter((option) => !seen.has(String(option.value)))];
  }, [toAccountBaseOptions, accountExtraOptions]);
  const selectedAccountLabel = React.useMemo(() => {
    if (!form.accountId) return null;
    return mergedAccountOptions.find((option) => option.value === form.accountId)?.label ?? null;
  }, [mergedAccountOptions, form.accountId]);
  const selectedToAccountLabel = React.useMemo(() => {
    if (!form.toAccountId) return null;
    return mergedToAccountOptions.find((option) => option.value === form.toAccountId)?.label ?? null;
  }, [mergedToAccountOptions, form.toAccountId]);

  const showAccount = form.accounts.length > 0;
  const showToAccount = form.kind === 'transfer' && form.accounts.filter((a) => a.id !== form.accountId).length > 0;

  const handleAddNewAccount = React.useCallback((field: 'source' | 'to') => {
    pendingAccountFieldRef.current = field;
    if (field === 'source') setShowAccountPicker(false);
    else setShowToAccountPicker(false);
    requestAnimationFrame(() => setShowAccountForm(true));
  }, []);

  const handleAccountFormClose = React.useCallback(() => {
    setShowAccountForm(false);
    if (!accountJustSavedRef.current) {
      if (pendingAccountFieldRef.current === 'source') setShowAccountPicker(true);
      else setShowToAccountPicker(true);
    }
    accountJustSavedRef.current = false;
  }, []);

  const handleAccountSaved = React.useCallback((item: { id: Id<'finance_accounts'>; name: string }) => {
    accountJustSavedRef.current = true;
    setAccountExtraOptions((previous) => [...previous, { value: item.id, label: item.name }]);
    if (pendingAccountFieldRef.current === 'source') form.setAccountId(item.id);
    else form.setToAccountId(item.id);
    setShowAccountForm(false);
  }, [form]);

  const sourceAccount = showAccount ? (
        <SheetSection label={t('finance.account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <EntityPickerField
            selectedLabel={selectedAccountLabel}
            placeholder={t('finance.select_account')}
            onPress={() => setShowAccountPicker(true)}
            onClear={() => form.setAccountId(undefined)}
          />
        </SheetSection>
      ) : null;

  const toAccount = showToAccount ? (
        <SheetSection label={t('finance.to_account').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <EntityPickerField
            selectedLabel={selectedToAccountLabel}
            placeholder={t('finance.select_account')}
            onPress={() => setShowToAccountPicker(true)}
            onClear={() => form.setToAccountId(undefined)}
          />
        </SheetSection>
      ) : null;

  return (
    <>
      {children({ sourceAccount, toAccount })}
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
    </>
  );
}
