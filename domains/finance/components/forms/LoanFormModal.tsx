import { getLocale, t } from '@/i18n';
import { Body, Button, Caption, Chip, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Calendar, Trash2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import type { UseLoanFormReturn } from '../../hooks/useLoanForm';
import type { RecurringFrequency } from '../../hooks/useRecurringForm';
import { OptionChipGroup } from './OptionChipGroup';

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

function parseDateKey(dayKey: string): Date {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(year, month - 1, day);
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
  const { colors, tokens, themeName } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(600, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);
  const isModern = themeName === 'modern';

  const isReadOnly = form.isEditing && !form.isOwned;
  const [showDatePicker, setShowDatePicker] = useState(false);

  const displayPrincipal = formatNumberInput(form.principal);

  const handlePrincipalChange = (text: string) => {
    const locale = getLocale();
    const cleaned = text.replace(/[^0-9.,]/g, '');
    const normalized = locale === 'es'
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
    form.setPrincipal(normalized);
  };

  const datePickerDate = useMemo(() => {
    const d = parseDateKey(form.startDate);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [form.startDate]);

  const startDateDisplay = useMemo(() => {
    const date = parseDateKey(form.startDate);
    if (Number.isNaN(date.getTime())) return form.startDate;
    return new Intl.DateTimeFormat(getLocale(), {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
  }, [form.startDate]);

  const handleDateChange = (_event: unknown, date?: Date) => {
    setShowDatePicker(Platform.OS === 'ios');
    if (date) {
      const yyyy = date.getFullYear();
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const dd = String(date.getDate()).padStart(2, '0');
      form.setStartDate(`${yyyy}-${mm}-${dd}`);
    }
  };

  const accentColor = useMemo(
    () => (form.type === 'internal' ? colors.successSoft : colors.actionEdit),
    [form.type, colors.successSoft, colors.actionEdit],
  );

  const paymentCardBackground = form.type === 'internal' ? colors.successSoft : colors.primarySoft;
  const paymentCardBorder = form.type === 'internal' ? colors.success : colors.border;
  const normalizedAccounts = useMemo(
    () => (accounts ?? []).map((acc) => ({
      ...acc,
      name: acc.name.trim().toLowerCase() === 'credito' ? 'Crédito' : acc.name,
    })),
    [accounts],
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

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_loan_title'),
      t('finance.delete_loan_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_loan_action'),
          style: 'destructive',
          onPress: async () => {
            const ok = await form.handleDelete();
            if (ok) onClose();
          },
        },
      ],
    );
  };

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_loan');
    if (isReadOnly) return t('finance.shared_loan');
    return t('finance.edit_loan');
  };

  return (
    <SharedEditorModal
      visible={visible}
      title={getTitle()}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={{ gap: 16, paddingBottom: 20 }}
      footer={(
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label={t('common.cancel')} variant="secondary" onPress={onClose} fullWidth />
          </View>
          {!isReadOnly && (
            <View style={{ flex: 1 }}>
              <Button
                label={form.isEditing ? t('common.save') : t('common.create')}
                variant="primary"
                tint={accentColor}
                onPress={() => void form.handleSubmit().then((ok) => ok && onClose())}
                disabled={form.isSubmitting}
                fullWidth
              />
            </View>
          )}
        </View>
      )}
    >
      <View style={{ gap: 12 }}>
        <Input label={t('finance.loan_name')} value={form.name} onChangeText={form.setName} placeholder="Préstamo coche" editable={!isReadOnly} />
        <Input label={t('finance.principal')} value={displayPrincipal} onChangeText={handlePrincipalChange} placeholder="10000" keyboardType="decimal-pad" editable={!isReadOnly} rightAddon="€" />
        <Input label={`${t('finance.loan_interest_rate')}`} value={form.interestRate} onChangeText={form.setInterestRate} placeholder="5" keyboardType="decimal-pad" editable={!isReadOnly} rightAddon="%" />
        <Input label={t('finance.term_months')} value={form.termMonths} onChangeText={form.setTermMonths} placeholder="60" keyboardType="number-pad" editable={!isReadOnly} />
      </View>

      <View style={{ gap: 6 }}>
        <Body color="subtext" style={{ letterSpacing: 1 }}>{t('finance.start_date')}</Body>
        <Pressable
          onPress={() => !isReadOnly && setShowDatePicker(true)}
          disabled={isReadOnly}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderWidth: isModern ? 1 : 2,
            borderColor: isModern ? colors.primary : colors.border,
            borderRadius: tokens.radius.md,
            backgroundColor: colors.card,
            paddingHorizontal: 12,
            paddingVertical: 11,
            minHeight: 44,
            opacity: isReadOnly ? 0.6 : 1,
          }}
        >
          <Body style={{ flex: 1, color: colors.text, fontWeight: '600' }}>{startDateDisplay}</Body>
          <Calendar size={18} color={colors.subtext} />
        </Pressable>
        {showDatePicker && (
          <DateTimePicker
            mode="date"
            value={datePickerDate}
            onChange={handleDateChange}
            accentColor={colors.primary}
          />
        )}
      </View>

      <OptionChipGroup
        label={t('finance.loan_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseLoanFormReturn['type'])}
        options={[
          { value: 'external', label: t('finance.loan_type_external') },
          { value: 'internal', label: t('finance.loan_type_internal') },
        ]}
        selectedTint={accentColor}
        selectedBorderColor={accentColor}
        chipMinHeight={44}
        chipPaddingHorizontal={14}
        chipPaddingVertical={8}
      />

      {normalizedAccounts.length > 0 && (
        <OptionChipGroup
          label={t('finance.account')}
          value={form.accountId ?? ''}
          onChange={(value) => form.setAccountId(value as any)}
          options={normalizedAccounts.map((acc) => ({ value: acc.id, label: acc.name }))}
          showChevron
          selectedTint={accentColor}
          chipMinHeight={44}
          chipPaddingHorizontal={14}
          chipPaddingVertical={8}
        />
      )}

      <OptionChipGroup
        label={t('finance.frequency')}
        value={form.frequency}
        onChange={(value) => form.setFrequency(value as RecurringFrequency)}
        options={FREQUENCY_OPTIONS}
        selectedTint={accentColor}
      />

      {form.frequency === 'weekly' && (
        <OptionChipGroup
          label={t('finance.day_of_week')}
          value={form.dayOfWeek}
          onChange={form.setDayOfWeek}
          options={DAY_OF_WEEK_OPTIONS}
          selectedTint={accentColor}
        />
      )}

      {form.frequency === 'semiMonthly' && (
        <View style={{ gap: 6 }}>
          <Body color="subtext" style={{ letterSpacing: 1 }}>{t('finance.days_of_month')}</Body>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input
                label=""
                value={form.daysOfMonth[0]}
                onChangeText={(v) => form.setDaysOfMonth([v, form.daysOfMonth[1]])}
                placeholder="1-31"
                keyboardType="number-pad"
                editable={!isReadOnly}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label=""
                value={form.daysOfMonth[1]}
                onChangeText={(v) => form.setDaysOfMonth([form.daysOfMonth[0], v])}
                placeholder="1-31"
                keyboardType="number-pad"
                editable={!isReadOnly}
              />
            </View>
          </View>
        </View>
      )}

      {['monthly', 'intervalMonths', 'yearly', 'intervalYears'].includes(form.frequency) && (
        <View style={{ gap: 6 }}>
          <Body color="subtext" style={{ letterSpacing: 1 }}>{t('finance.day_of_month')}</Body>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input
                label=""
                value={form.isLastDay ? '' : form.dayOfMonth === '0' ? '' : form.dayOfMonth}
                onChangeText={(v) => {
                  form.setIsLastDay(false);
                  form.setDayOfMonth(v);
                }}
                placeholder="1-31"
                keyboardType="number-pad"
                editable={!isReadOnly && !form.isLastDay}
                style={form.isLastDay ? { opacity: 0.4 } : undefined}
              />
            </View>
            <View style={{ flex: 1, justifyContent: 'center' }}>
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Body style={{ color: colors.text, fontWeight: '600' }}>{t('finance.last_day')}</Body>
                </View>
              </Chip>
            </View>
          </View>
        </View>
      )}

      {['intervalMonths', 'intervalYears'].includes(form.frequency) && (
        <Input
          label={t('finance.interval')}
          value={form.interval}
          onChangeText={form.setInterval}
          placeholder="2"
          keyboardType="number-pad"
          editable={!isReadOnly}
        />
      )}

      {['yearly', 'intervalYears'].includes(form.frequency) && (
        <OptionChipGroup
          label={t('finance.month_of_year')}
          value={form.monthOfYear}
          onChange={form.setMonthOfYear}
          options={MONTH_OPTIONS}
          selectedTint={accentColor}
        />
      )}

      {categories && categories.length > 0 && (
        <OptionChipGroup
          label={t('finance.category')}
          value={form.categoryId ?? ''}
          onChange={(value) => form.setCategoryId(value as any)}
          options={categories.map((cat) => ({ value: cat.id, label: cat.name }))}
          showChevron
          selectedTint={accentColor}
          chipMinHeight={44}
          chipPaddingHorizontal={14}
          chipPaddingVertical={8}
        />
      )}

      {monthlyPayment !== null && paymentDisplay !== null && (
        <View
          style={{
            backgroundColor: paymentCardBackground,
            borderRadius: tokens.radius.md,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderWidth: 1,
            borderColor: paymentCardBorder,
            alignItems: 'center',
            gap: 2,
            marginTop: 8,
            marginBottom: 10,
          }}
        >
          <Caption color="text" style={{ fontWeight: '600', opacity: 0.9 }}>
            {t('finance.loan_monthly_estimated')}
          </Caption>
          <Body style={{ fontWeight: '700', fontSize: 18, color: colors.text }}>{paymentDisplay}</Body>
        </View>
      )}

      {form.isEditing && form.isOwned && (
        <Pressable
          onPress={handleDeletePress}
          disabled={form.isDeleting}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 10,
            borderRadius: tokens.radius.md,
            backgroundColor: colors.dangerSoft,
            borderWidth: 1,
            borderColor: colors.danger,
            marginBottom: 8,
          }}
        >
          <Trash2 size={16} color={colors.danger} />
          <Body color="danger">{form.isDeleting ? t('common.loading') : t('finance.delete_loan_action')}</Body>
        </Pressable>
      )}

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
