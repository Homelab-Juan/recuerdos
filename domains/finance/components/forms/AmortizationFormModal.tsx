import { getLocale, t } from '@/i18n';
import { Body, Input } from '@/shared/ui/components';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useTheme } from '@/shared/ui/theme';
import { useAccountForm } from '@/domains/finance/hooks';
import type { Id } from '@/convex/_generated/dataModel';
import { AccountFormModal } from '@/domains/finance/components/forms';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import type { UseAmortizationFormReturn } from '../../hooks/useAmortizationForm';

import { formatFinanceAmount } from '../../utils';

type AmortizationFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseAmortizationFormReturn;
  /**
   * The current remaining principal of the loan, used as a sanity
   * check (you can't amortize more than the remaining principal).
   * Also surfaced to the user as a hint.
   */
  remainingPrincipal: number;
  accounts?: { id: string; name: string; currentBalance: number }[];
};

const TYPE_OPTIONS = [
  { value: 'partial' as const, label: t('finance.amortization_type_partial') },
  { value: 'full' as const, label: t('finance.amortization_type_full') },
];

const STRATEGY_OPTIONS = [
  { value: 'reduce_installment' as const, label: t('finance.amortization_strategy_installment') },
  { value: 'reduce_term' as const, label: t('finance.amortization_strategy_term') },
];

const FEE_TYPE_OPTIONS = [
  { value: 'fixed' as const, label: t('finance.amortization_fee_fixed') },
  { value: 'percentage' as const, label: t('finance.amortization_fee_percentage') },
];

function formatNumberInput(value: string): string {
  if (!value) return value;
  const normalized = value.replace(',', '.');
  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num)) return value;
  const [intPart, decPart] = normalized.split('.');
  const locale = getLocale();
  const thousandSep = locale === 'es' ? '.' : ',';
  const decimalSep = locale === 'es' ? ',' : '.';
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandSep);
  return decPart !== undefined ? `${formattedInt}${decimalSep}${decPart}` : formattedInt;
}

function formatCurrency(amount: number): string {
  const locale = getLocale();
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function AmortizationFormModal({
  visible,
  onClose,
  form,
  remainingPrincipal,
  accounts,
}: AmortizationFormModalProps) {
  // useTheme remainder: ChipGroup selectedTint takes a plain color string, not a className.
  const { colors, tokens } = useTheme();

  // Live preview of the fee amount.
  const feePreview = (() => {
    const amount = Number.parseFloat(form.amount.replace(',', '.'));
    const value = Number.parseFloat(form.feeValue.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    if (!Number.isFinite(value) || value < 0) return null;
    return form.feeType === 'percentage' ? (amount * value) / 100 : value;
  })();

  // ── Inline account creation ──────────────────────────────────────
  const accountForm = useAccountForm();
  const [accountExtraOptions, setAccountExtraOptions] = useState<
    { value: Id<'finance_accounts'>; label: string }[]
  >([]);
  const accountOptions = useMemo(
    () =>
      (accounts ?? []).map((a) => ({ value: a.id as Id<'finance_accounts'>, label: a.name, rightLabel: formatFinanceAmount(a.currentBalance) })),
    [accounts],
  );
  const mergedAccountOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const o of accountOptions) seen.add(String(o.value));
    const extras = accountExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...accountOptions, ...extras];
  }, [accountOptions, accountExtraOptions]);
  const selectedAccountLabel = useMemo(() => {
    if (!form.accountId) return null;
    const found = mergedAccountOptions.find((o) => o.value === form.accountId);
    return found?.label ?? null;
  }, [mergedAccountOptions, form.accountId]);

  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [showAccountForm, setShowAccountForm] = useState(false);
  const accountJustSavedRef = useRef(false);

  const handleAddNewAccount = useCallback(() => {
    setShowAccountPicker(false);
    requestAnimationFrame(() => setShowAccountForm(true));
  }, []);

  const handleAccountFormClose = useCallback(() => {
    setShowAccountForm(false);
    if (!accountJustSavedRef.current) setShowAccountPicker(true);
    accountJustSavedRef.current = false;
  }, []);

  const handleAccountSaved = useCallback(
    (item: { id: Id<'finance_accounts'>; name: string }) => {
      accountJustSavedRef.current = true;
      setAccountExtraOptions((prev) => [...prev, { value: item.id, label: item.name }]);
      form.setAccountId(item.id as any);
      setShowAccountForm(false);
    },
    [form],
  );

  return (
    <>
      <Sheet
        visible={visible}
        onClose={() => {
          form.resetForm();
          onClose();
        }}
      mode="edit"
      title={t('finance.loan_add_amortization')}
      error={form.error ?? null}
      footerActions={{
        save: {
          onPress: () => void form.handleSubmit().then((ok) => ok && onClose()),
          label: form.isSubmitting ? t('common.loading') : t('common.save'),
          disabled: form.isSubmitting,
        },
      }}
    >
      <SheetSection label={t('finance.day_key')}>
        <DatePickerField value={form.dayKey} onChange={form.setDayKey} />
      </SheetSection>

      <SheetSection label={t('finance.amount')}>
        <Input
          value={formatNumberInput(form.amount)}
          onChangeText={(text) => {
            const locale = getLocale();
            const cleaned = text.replace(/[^0-9.,]/g, '');
            const normalized =
              locale === 'es'
                ? cleaned.replace(/\./g, '').replace(',', '.')
                : cleaned.replace(/,/g, '');
            form.setAmount(normalized);
          }}
          placeholder={String(Math.round(remainingPrincipal))}
          keyboardType="decimal-pad"
          rightAddon="€"
        />
        <Body style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>
          {t('finance.loan_remaining_principal')}: {formatCurrency(remainingPrincipal)}
        </Body>
      </SheetSection>

      <SheetSection label={t('finance.loan_type')}>
        <ChipGroup<typeof TYPE_OPTIONS[number]['value']>
          options={TYPE_OPTIONS}
          value={form.type}
          onChange={(value) => form.setType(value)}
          selectedTint={colors.actionEdit}
        />
      </SheetSection>

      <SheetSection label={t('finance.amortization_strategy_installment')}>
        <ChipGroup<typeof STRATEGY_OPTIONS[number]['value']>
          options={STRATEGY_OPTIONS}
          value={form.strategy}
          onChange={(value) => form.setStrategy(value)}
          selectedTint={colors.actionEdit}
        />
      </SheetSection>

      <SheetSection label={t('finance.amortization_fee_fixed')}>
        <ChipGroup<typeof FEE_TYPE_OPTIONS[number]['value']>
          options={FEE_TYPE_OPTIONS}
          value={form.feeType}
          onChange={(value) => form.setFeeType(value)}
          selectedTint={colors.actionEdit}
        />
        <Input
          value={form.feeValue}
          onChangeText={form.setFeeValue}
          placeholder="0"
          keyboardType="decimal-pad"
          rightAddon={form.feeType === 'percentage' ? '%' : '€'}
        />
        {feePreview !== null && feePreview > 0 ? (
          <Body style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>
            {formatCurrency(feePreview)}
          </Body>
        ) : null}
      </SheetSection>

      {accounts && accounts.length > 0 ? (
        <SheetSection label={t('finance.account')}>
          <EntityPickerField
            selectedLabel={selectedAccountLabel}
            placeholder={t('finance.select_account')}
            onPress={() => setShowAccountPicker(true)}
            onClear={() => form.setAccountId(undefined as any)}
          />
        </SheetSection>
      ) : null}

      <View
        className="bg-primary-soft border-border"
        style={{
          borderRadius: tokens.radius.md,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderWidth: 1,
          alignItems: 'center',
          gap: 2,
          marginTop: 8,
          marginBottom: 10,
        }}
      >
        <Body style={{ fontSize: 12, opacity: 0.8 }}>
          {t('finance.loan_remaining_principal')}: {formatCurrency(remainingPrincipal)}
        </Body>
      </View>

      <PickerSheet<Id<'finance_accounts'>>
        visible={showAccountPicker}
        searchable
        onClose={() => setShowAccountPicker(false)}
        title={t('finance.account')}
        options={mergedAccountOptions}
        value={form.accountId as Id<'finance_accounts'> | undefined}
        onChange={(value) => {
          form.setAccountId(value as any);
          setShowAccountPicker(false);
        }}
        addLabel={accounts && accounts.length > 0 ? `+ ${t('finance.add_account')}` : undefined}
        onAddNew={accounts && accounts.length > 0 ? handleAddNewAccount : undefined}
      />

      <AccountFormModal
        visible={showAccountForm}
        onClose={handleAccountFormClose}
        form={accountForm}
        onSaved={handleAccountSaved}
      />
    </Sheet>
  </>
);
}
