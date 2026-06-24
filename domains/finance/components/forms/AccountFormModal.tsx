import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Input } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { ChipGroup } from '@/ui/components/sheets/ChipGroup';
import { FieldRow } from '@/ui/components/sheets/FieldRow';
import { PickerField } from '@/ui/components/sheets/PickerField';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';
import { Trash2 } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import type { UseAccountFormReturn } from '../../hooks/useAccountForm';
import { FinanceAmountField } from './FinanceAmountField';

type AccountOption = { id: Id<'finance_accounts'>; name: string; type: string };

type AccountFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseAccountFormReturn;
  availableAccounts?: AccountOption[];
};

const ACCOUNT_TYPE_OPTIONS = [
  { value: 'checking' as const, label: t('finance.account_type_checking') },
  { value: 'savings' as const, label: t('finance.account_type_savings') },
  { value: 'investment' as const, label: t('finance.account_type_investment') },
  { value: 'credit' as const, label: t('finance.account_type_credit') },
];

// A small curated list of common IANA timezones. The picker uses
// PickerField; the full list via Intl.supportedValuesOf is huge and
// mostly noise. The device timezone is the default for new accounts.
const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: 'Europe/Madrid', label: 'Europe/Madrid (UTC+1/+2)' },
  { value: 'Europe/London', label: 'Europe/London (UTC+0/+1)' },
  { value: 'Europe/Paris', label: 'Europe/Paris (UTC+1/+2)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (UTC+1/+2)' },
  { value: 'America/New_York', label: 'America/New_York (UTC-5/-4)' },
  { value: 'America/Chicago', label: 'America/Chicago (UTC-6/-5)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (UTC-8/-7)' },
  { value: 'America/Mexico_City', label: 'America/Mexico_City (UTC-6/-5)' },
  { value: 'America/Sao_Paulo', label: 'America/Sao_Paulo (UTC-3)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (UTC+9)' },
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8)' },
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (UTC+5:30)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (UTC+10/+11)' },
  { value: 'UTC', label: 'UTC' },
];

export function AccountFormModal({ visible, onClose, form, availableAccounts = [] }: AccountFormModalProps) {
  const { colors } = useTheme();

  const isReadOnly = form.isEditing && !form.isOwned;
  const isCredit = form.type === 'credit';
  const showInitialBalance = !form.isEditing && !isCredit;
  const showDelete = form.isEditing && form.isOwned;

  const nonCreditAccounts = availableAccounts.filter((a) => a.type !== 'credit');

  const title = !form.isEditing
    ? t('finance.add_account')
    : isReadOnly
      ? t('finance.shared_account')
      : t('finance.edit_account');

  const handleDeletePress = () => {
    if (form.handleDelete) {
      void form.handleDelete().then((ok) => {
        if (ok) onClose();
      });
    }
  };

  const footerActions = React.useMemo(() => {
    const base = { cancel: { onPress: onClose } };
    const destructiveAction = showDelete
      ? {
          onPress: handleDeletePress,
          label: form.isDeleting ? t('common.loading') : t('finance.delete_account_action'),
          disabled: form.isDeleting,
        }
      : undefined;
    if (isReadOnly) {
      return { ...base, ...(destructiveAction ? { destructive: destructiveAction } : {}) };
    }
    return {
      ...base,
      save: {
        onPress: () => void form.handleSubmit().then((ok) => ok && onClose()),
        label: form.isEditing ? t('common.save') : t('common.create'),
        disabled: form.isSubmitting,
      },
      ...(destructiveAction ? { destructive: destructiveAction } : {}),
    };
  }, [isReadOnly, showDelete, form.isDeleting, form.isSubmitting, form.isEditing, onClose, form, handleDeletePress]);

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      mode="edit"
      title={title}
      error={form.error ?? null}
      footerActions={footerActions}
    >
      <SheetSection label={t('finance.account_name')}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder="Banco principal"
          editable={!isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.account_type')}>
        <ChipGroup<UseAccountFormReturn['type']>
          options={ACCOUNT_TYPE_OPTIONS}
          value={form.type}
          onChange={(value) => form.setType(value)}
        />
      </SheetSection>

      {isCredit ? (
        <>
          {nonCreditAccounts.length > 0 ? (
            <SheetSection label={t('finance.credit_parent_account')}>
              <PickerField<Id<'finance_accounts'>>
                options={nonCreditAccounts.map((a) => ({ value: a.id, label: a.name }))}
                value={form.parentAccountId}
                onChange={(value) => form.setParentAccountId(value)}
              />
            </SheetSection>
          ) : null}

          <SheetSection label={t('finance.credit_limit')}>
            <FinanceAmountField value={form.creditLimit} onChangeText={form.setCreditLimit} />
          </SheetSection>

          <SheetSection label={t('finance.payment_day')}>
            <FieldRow>
              <Input
                value={form.paymentDay}
                onChangeText={form.setPaymentDay}
                placeholder="1-31"
                keyboardType="number-pad"
                editable={!isReadOnly}
              />
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <Pressable
                  onPress={() => form.setPaymentDay(form.paymentDay === '0' ? '' : '0')}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 20,
                    borderWidth: 1.5,
                    borderColor: form.paymentDay === '0' ? colors.primary : colors.border,
                    backgroundColor: form.paymentDay === '0' ? colors.primarySoft : colors.card,
                  }}
                >
                  <Body style={{ color: colors.text, fontWeight: '600' }}>{t('finance.payment_day_last')}</Body>
                </Pressable>
              </View>
            </FieldRow>
          </SheetSection>

          <SheetSection label={t('finance.reset_day')}>
            <FieldRow>
              <Input
                value={form.resetDay}
                onChangeText={form.setResetDay}
                placeholder="1-31"
                keyboardType="number-pad"
                editable={!isReadOnly}
              />
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <Pressable
                  onPress={() => form.setResetDay(form.resetDay === '0' ? '' : '0')}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 20,
                    borderWidth: 1.5,
                    borderColor: form.resetDay === '0' ? colors.primary : colors.border,
                    backgroundColor: form.resetDay === '0' ? colors.primarySoft : colors.card,
                  }}
                >
                  <Body style={{ color: colors.text, fontWeight: '600' }}>{t('finance.reset_day_last')}</Body>
                </Pressable>
              </View>
            </FieldRow>
          </SheetSection>

          <SheetSection label={t('finance.closing_time')}>
            <FieldRow>
              <Input
                value={form.closingTime}
                onChangeText={form.setClosingTime}
                placeholder="23:59"
                keyboardType="numbers-and-punctuation"
                editable={!isReadOnly}
              />
            </FieldRow>
          </SheetSection>

          <SheetSection label={t('finance.timezone')}>
            <PickerField<string>
              options={COMMON_TIMEZONES}
              value={form.timezone || undefined}
              onChange={(value) => form.setTimezone(value ?? '')}
            />
          </SheetSection>

          {form.cycleConfigChangedMidCycle ? (
            <SheetSection label="">
              <View
                style={{
                  padding: 12,
                  borderRadius: 8,
                  backgroundColor: colors.accentSoft,
                  borderWidth: 1,
                  borderColor: colors.accent,
                }}
              >
                <Body style={{ fontWeight: '600', color: colors.text }}>
                  {t('finance.cycle_config_change_notice_title')}
                </Body>
                <Body style={{ color: colors.subtext, marginTop: 6 }}>
                  {t('finance.cycle_config_change_notice_body')}
                </Body>
              </View>
            </SheetSection>
          ) : null}

          <SheetSection label={t('finance.installment_months')}>
            <Input
              value={form.installmentMonths}
              onChangeText={form.setInstallmentMonths}
              placeholder="1"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.interest_rate')}>
            <Input
              value={form.interestRate}
              onChangeText={form.setInterestRate}
              placeholder="0"
              keyboardType="decimal-pad"
              editable={!isReadOnly}
              rightAddon="%"
            />
          </SheetSection>
        </>
      ) : null}

      {showInitialBalance ? (
        <SheetSection label={t('finance.initial_balance')}>
          <FinanceAmountField value={form.initialBalance} onChangeText={form.setInitialBalance} />
        </SheetSection>
      ) : null}

      <SheetSection label={t('finance.currency')}>
        <Input value={form.currency} editable={false} />
      </SheetSection>
    </Sheet>
  );
}
