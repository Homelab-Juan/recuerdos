import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { FieldRow } from '@/shared/ui/components/sheets/FieldRow';
import { PickerField } from '@/shared/ui/components/sheets/PickerField';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { TimePickerField } from '@/shared/ui/components/sheets/TimePickerField';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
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
  onSaved?: (account: { id: Id<'finance_accounts'>; name: string }) => void;
};

const ACCOUNT_TYPE_OPTIONS = [
  { value: 'checking' as const, label: t('finance.account_type_checking') },
  { value: 'savings' as const, label: t('finance.account_type_savings') },
  { value: 'investment' as const, label: t('finance.account_type_investment') },
  { value: 'credit' as const, label: t('finance.account_type_credit') },
];

function detectDeviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || t('finance.timezone_fallback');
  } catch {
    return t('finance.timezone_fallback');
  }
}

// Build the picker list from the canonical IANA database. The device's
// own timezone is promoted to the top with a localized hint so the
// common case (card billing in the user's locale) needs zero search.
// PickerField is already searchable by default, so the 400+ entries
// are fine to render — the user types to filter.
function buildTimezoneOptions(): ReadonlyArray<{ value: string; label: string }> {
  const deviceTz = detectDeviceTimezone();
  const hint = t('finance.timezone_device_hint');
  const fullList: string[] = (() => {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf?.('timeZone');
    return Array.isArray(supported) ? supported : [];
  })();
  // De-dupe + sort (the runtime returns them alphabetically already,
  // but explicit sort keeps the order stable across engines).
  const seen = new Set<string>();
  const deduped = fullList.filter((tz) => {
    if (seen.has(tz)) return false;
    seen.add(tz);
    return true;
  }).sort();
  const rest = deduped
    .filter((tz) => tz !== deviceTz)
    .map((tz) => ({ value: tz, label: tz }));
  return [
    { value: deviceTz, label: `${deviceTz} (${hint})` },
    ...rest,
  ];
}

const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = buildTimezoneOptions();

export function AccountFormModal({ visible, onClose, form, availableAccounts = [], onSaved }: AccountFormModalProps) {
  const { showConfirm } = useConfirm();
  const { colors } = useTheme();

  const isReadOnly = form.isEditing && !form.isOwned;
  const isCredit = form.type === 'credit';
  const showInitialBalance = !form.isEditing;
  const showDelete = form.isEditing && form.isOwned;

  const nonCreditAccounts = availableAccounts.filter((a) => a.type !== 'credit');

  const title = !form.isEditing
    ? t('finance.add_account')
    : isReadOnly
      ? t('finance.shared_account')
      : t('finance.edit_account');

  const handleDeletePress = () => {
    showConfirm({
      title: t('finance.delete_account_title'),
      message: t('finance.delete_account_confirm'),
      confirmLabel: t('finance.delete_account_action'),
      destructive: true,
      onConfirm: async () => {
        const ok = await form.handleDelete();
        if (ok) onClose();
      },
    });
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
        onPress: () => void form.handleSubmit().then((result) => {
          if (result) {
            onSaved?.({ id: result.id, name: form.name });
            onClose();
          }
        }),
        label: form.isEditing ? t('common.save') : t('common.create'),
        // Phase E: disable save when the form has a
        // paymentDayError. The server will also reject the
        // mutation (defensive), so this is the user-friendly
        // belt-and-braces.
        disabled: form.isSubmitting || form.paymentDayError !== null,
      },
      ...(destructiveAction ? { destructive: destructiveAction } : {}),
    };
  }, [isReadOnly, showDelete, form.isDeleting, form.isSubmitting, form.isEditing, onClose, form, handleDeletePress, form.paymentDayError, onSaved]);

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
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Input
                  value={form.paymentDay}
                  onChangeText={form.setPaymentDay}
                  placeholder="1-31"
                  keyboardType="number-pad"
                  editable={!isReadOnly}
                />
              </View>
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
            {/*
             * Phase E: inline validation for the credit-account
             * form. The hook computes paymentDayError from the
             * current (paymentDay, resetDay) pair using the same
             * shared helper the server uses (lib/finance/
             * cycleValidation.ts). When the user picks a bad
             * config, the error renders below the field and the
             * save button is disabled (see the disabled prop on
             * the action button at the bottom of the modal).
             * Server also throws the same i18n key for direct
             * API use.
             */}
            {form.paymentDayError ? (
              <Body
                style={{ color: colors.danger, marginTop: 8 }}
                numberOfLines={0}
              >
                {t(`finance.${form.paymentDayError}`)}
              </Body>
            ) : null}
          </SheetSection>

          <SheetSection label={t('finance.reset_day')}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Input
                  value={form.resetDay}
                  onChangeText={form.setResetDay}
                  placeholder="1-31"
                  keyboardType="number-pad"
                  editable={!isReadOnly}
                />
              </View>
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
          </SheetSection>

          <SheetSection label={t('finance.closing_time')}>
            <FieldRow>
              <TimePickerField
                value={form.closingTime}
                onChange={(val) => form.setClosingTime(val)}
                disabled={isReadOnly}
              />
            </FieldRow>
          </SheetSection>

          <SheetSection label={t('finance.timezone')}>
            <PickerField<string>
              options={[...TIMEZONE_OPTIONS]}
              value={form.timezone || undefined}
              onChange={(value) => form.setTimezone(value ?? '')}
              searchable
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
        <SheetSection label={isCredit ? t('finance.credit_outstanding_balance') : t('finance.initial_balance')}>
          <FinanceAmountField value={form.initialBalance} onChangeText={form.setInitialBalance} />
        </SheetSection>
      ) : null}

      <SheetSection label={t('finance.currency')}>
        <Input value={form.currency} editable={false} />
      </SheetSection>
    </Sheet>
  );
}
