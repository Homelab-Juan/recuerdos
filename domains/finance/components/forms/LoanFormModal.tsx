import { getLocale, t } from '@/i18n';
import { Body, Button, Chip, Input } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Body as Text } from '@/ui/components/Typography';
import React, { useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import type { UseLoanFormReturn } from '../../hooks/useLoanForm';
import type { RecurringFrequency } from '../../hooks/useRecurringForm';
import { ChipGroup } from '@/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/ui/components/sheets/DatePickerField';
import { FieldRow } from '@/ui/components/sheets/FieldRow';
import { PickerField } from '@/ui/components/sheets/PickerField';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';

const FREQUENCY_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: 'daily', label: t('finance.frequency_daily') },
  { value: 'weekly', label: t('finance.frequency_weekly') },
  { value: 'semiMonthly', label: t('finance.frequency_semiMonthly') },
  { value: 'monthly', label: t('finance.frequency_monthly') },
  { value: 'intervalMonths', label: t('finance.frequency_intervalMonths') },
  { value: 'yearly', label: t('finance.frequency_yearly') },
  { value: 'intervalYears', label: t('finance.frequency_intervalYears') },
];

const DAY_OF_WEEK_OPTIONS = [
  { value: '1', label: t('finance.monday') },
  { value: '2', label: t('finance.tuesday') },
  { value: '3', label: t('finance.wednesday') },
  { value: '4', label: t('finance.thursday') },
  { value: '5', label: t('finance.friday') },
  { value: '6', label: t('finance.saturday') },
  { value: '0', label: t('finance.sunday') },
];

const MONTH_OPTIONS = [
  { value: '1', label: t('finance.january') },
  { value: '2', label: t('finance.february') },
  { value: '3', label: t('finance.march') },
  { value: '4', label: t('finance.april') },
  { value: '5', label: t('finance.may') },
  { value: '6', label: t('finance.june') },
  { value: '7', label: t('finance.july') },
  { value: '8', label: t('finance.august') },
  { value: '9', label: t('finance.september') },
  { value: '10', label: t('finance.october') },
  { value: '11', label: t('finance.november') },
  { value: '12', label: t('finance.december') },
];

type LoanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseLoanFormReturn;
  accounts?: { id: string; name: string }[];
  categories?: { id: string; name: string }[];
};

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

function calculateMonthlyPayment(principal: number, annualRate: number, months: number): number | null {
  if (principal <= 0 || months <= 0) return null;
  if (annualRate === 0) return principal / months;
  const monthlyRate = annualRate / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, months);
  if (!Number.isFinite(factor)) return null;
  return principal * (monthlyRate * factor) / (factor - 1);
}

export function LoanFormModal({ visible, onClose, form, accounts, categories }: LoanFormModalProps) {
  const { colors, tokens } = useTheme();
  const isReadOnly = form.isEditing && !form.isOwned;

  const displayPrincipal = formatNumberInput(form.principal);

  const handlePrincipalChange = (text: string) => {
    const locale = getLocale();
    const cleaned = text.replace(/[^0-9.,]/g, '');
    const normalized = locale === 'es'
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
    form.setPrincipal(normalized);
  };

  const accentColor = form.type === 'internal' ? colors.successSoft : colors.actionEdit;

  const normalizedAccounts = useMemo(
    () =>
      (accounts ?? []).map((acc) => ({
        ...acc,
        name: form.displayAccountName(acc.name),
      })),
    [accounts, form],
  );

  const monthlyPayment = useMemo(() => {
    const principal = Number.parseFloat(form.principal.replace(',', '.'));
    const rate = Number.parseFloat(form.interestRate.replace(',', '.'));
    const months = Number.parseInt(form.termMonths, 10);
    if (!Number.isFinite(principal) || !Number.isFinite(rate) || !Number.isFinite(months)) return null;
    return calculateMonthlyPayment(principal, rate, months);
  }, [form.principal, form.interestRate, form.termMonths]);

  const paymentDisplay = useMemo(() => {
    if (monthlyPayment === null) return null;
    const locale = getLocale();
    return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(monthlyPayment);
  }, [monthlyPayment]);

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_loan');
    if (isReadOnly) return t('finance.shared_loan');
    return t('finance.edit_loan');
  };

  const showDelete = form.isEditing && form.isOwned;

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      mode="edit"
      title={getTitle()}
      error={form.error ?? null}
      footerActions={{
        cancel: { onPress: onClose },
        ...(isReadOnly
          ? {}
          : {
              save: {
                onPress: () => void form.handleSubmit().then((ok) => ok && onClose()),
                label: form.isEditing ? t('common.save') : t('common.create'),
                disabled: form.isSubmitting,
              },
            }),
        ...(showDelete
          ? {
              destructive: {
                onPress: () => void form.handleDelete().then((ok) => ok && onClose()),
                label: form.isDeleting ? t('common.loading') : t('finance.delete_loan_action'),
                disabled: form.isDeleting,
              },
            }
          : {}),
      }}
    >
      <SheetSection label={t('finance.loan_name')}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder="Préstamo coche"
          editable={!isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.principal')}>
        <Input
          value={displayPrincipal}
          onChangeText={handlePrincipalChange}
          placeholder="10000"
          keyboardType="decimal-pad"
          editable={!isReadOnly}
          rightAddon="€"
        />
      </SheetSection>

      <SheetSection label={t('finance.loan_interest_rate')}>
        <Input
          value={form.interestRate}
          onChangeText={form.setInterestRate}
          placeholder="5"
          keyboardType="decimal-pad"
          editable={!isReadOnly}
          rightAddon="%"
        />
      </SheetSection>

      <SheetSection label={t('finance.term_months')}>
        <Input
          value={form.termMonths}
          onChangeText={form.setTermMonths}
          placeholder="60"
          keyboardType="number-pad"
          editable={!isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.start_date')}>
        <DatePickerField
          label={t('finance.start_date')}
          value={form.startDate}
          onChange={form.setStartDate}
          disabled={isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.loan_type')}>
        <ChipGroup<UseLoanFormReturn['type']>
          options={[
            { value: 'external', label: t('finance.loan_type_external') },
            { value: 'internal', label: t('finance.loan_type_internal') },
          ]}
          value={form.type}
          onChange={(value) => form.setType(value)}
          selectedTint={accentColor}
          selectedBorderColor={accentColor}
        />
      </SheetSection>

      {normalizedAccounts.length > 0 ? (
        <SheetSection label={t('finance.account')}>
          <PickerField<string>
            label={t('finance.account')}
            options={normalizedAccounts.map((acc) => ({ value: acc.id, label: acc.name }))}
            value={form.accountId}
            onChange={(value) => form.setAccountId(value as any)}
          />
        </SheetSection>
      ) : null}

      <SheetSection label={t('finance.frequency')}>
        <ChipGroup<RecurringFrequency>
          options={FREQUENCY_OPTIONS}
          value={form.frequency}
          onChange={(value) => form.setFrequency(value)}
          selectedTint={accentColor}
        />
      </SheetSection>

      {form.frequency === 'weekly' ? (
        <SheetSection label={t('finance.day_of_week')}>
          <ChipGroup<string>
            options={DAY_OF_WEEK_OPTIONS}
            value={form.dayOfWeek}
            onChange={(value) => form.setDayOfWeek(value)}
            selectedTint={accentColor}
          />
        </SheetSection>
      ) : null}

      {form.frequency === 'semiMonthly' ? (
        <SheetSection label={t('finance.days_of_month')}>
          <FieldRow>
            <Input
              value={form.daysOfMonth[0]}
              onChangeText={(v) => form.setDaysOfMonth([v, form.daysOfMonth[1]])}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
            <Input
              value={form.daysOfMonth[1]}
              onChangeText={(v) => form.setDaysOfMonth([form.daysOfMonth[0], v])}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </FieldRow>
        </SheetSection>
      ) : null}

      {['monthly', 'intervalMonths', 'yearly', 'intervalYears'].includes(form.frequency) ? (
        <SheetSection label={t('finance.day_of_month')}>
          <FieldRow>
            <Input
              value={form.isLastDay ? '' : form.dayOfMonth === '0' ? '' : form.dayOfMonth}
              onChangeText={(v) => {
                form.setIsLastDay(false);
                form.setDayOfMonth(v);
              }}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly && !form.isLastDay}
            />
            <View style={{ justifyContent: 'center' }}>
              <Chip
                selected={form.isLastDay}
                selectedBackgroundColor={accentColor}
                onPress={() => {
                  if (isReadOnly) return;
                  if (form.isLastDay) {
                    form.setIsLastDay(false);
                    form.setDayOfMonth('1');
                  } else {
                    form.setIsLastDay(true);
                    form.setDayOfMonth('0');
                  }
                }}
              >
                <Text style={{ color: colors.text, fontWeight: '600' }}>{t('finance.last_day')}</Text>
              </Chip>
            </View>
          </FieldRow>
        </SheetSection>
      ) : null}

      {['intervalMonths', 'intervalYears'].includes(form.frequency) ? (
        <SheetSection label={t('finance.interval')}>
          <Input
            value={form.interval}
            onChangeText={form.setInterval}
            placeholder="2"
            keyboardType="number-pad"
            editable={!isReadOnly}
          />
        </SheetSection>
      ) : null}

      {['yearly', 'intervalYears'].includes(form.frequency) ? (
        <SheetSection label={t('finance.month_of_year')}>
          <ChipGroup<string>
            options={MONTH_OPTIONS}
            value={form.monthOfYear}
            onChange={(value) => form.setMonthOfYear(value)}
            selectedTint={accentColor}
          />
        </SheetSection>
      ) : null}

      {categories && categories.length > 0 ? (
        <SheetSection label={t('finance.category')}>
          <PickerField<string>
            label={t('finance.category')}
            options={categories.map((cat) => ({ value: cat.id, label: cat.name }))}
            value={form.categoryId}
            onChange={(value) => form.setCategoryId(value as any)}
          />
        </SheetSection>
      ) : null}

      {monthlyPayment !== null && paymentDisplay !== null ? (
        <View
          style={{
            backgroundColor: form.type === 'internal' ? colors.successSoft : colors.primarySoft,
            borderRadius: tokens.radius.md,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderWidth: 1,
            borderColor: form.type === 'internal' ? colors.success : colors.border,
            alignItems: 'center',
            gap: 2,
            marginTop: 8,
            marginBottom: 10,
          }}
        >
          <Body style={{ fontWeight: '600', opacity: 0.9 }}>
            {t('finance.loan_monthly_estimated')}
          </Body>
          <Body style={{ fontWeight: '700', fontSize: 18, color: colors.text }}>{paymentDisplay}</Body>
        </View>
      ) : null}
    </Sheet>
  );
}
