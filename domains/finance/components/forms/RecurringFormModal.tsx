import { t } from '@/i18n';
import { Body, Button, Chip, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { useMemo } from 'react';
import { Alert, Pressable, useWindowDimensions, View } from 'react-native';

import type { RecurringFrequency, UseRecurringFormReturn } from '../../hooks/useRecurringForm';
import { OptionChipGroup } from './OptionChipGroup';

type RecurringFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseRecurringFormReturn;
  accounts?: { id: string; name: string }[];
  categories?: { id: string; name: string }[];
};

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

export function RecurringFormModal({ visible, onClose, form, accounts, categories }: RecurringFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(600, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  const isReadOnly = (form.isEditing && !form.isOwned) || !!form.loanId;

  const accentColor = useMemo(
    () => (form.kind === 'income' ? colors.successSoft : colors.actionEdit),
    [form.kind, colors.successSoft, colors.actionEdit],
  );

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_recurring_title'),
      t('finance.delete_recurring_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_recurring_action'),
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
    if (!form.isEditing) return t('finance.add_recurring');
    if (!!form.loanId) return t('finance.loan_recurring');
    if (isReadOnly) return t('finance.shared_recurring');
    return t('finance.edit_recurring');
  };

  const needsDayOfMonth = ['monthly', 'intervalMonths', 'yearly', 'intervalYears'].includes(form.frequency);
  const needsDayOfWeek = form.frequency === 'weekly';
  const needsDaysOfMonth = form.frequency === 'semiMonthly';
  const needsInterval = ['intervalMonths', 'intervalYears'].includes(form.frequency);
  const needsMonthOfYear = ['yearly', 'intervalYears'].includes(form.frequency);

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
      bodyContentContainerStyle={{ gap: 24, paddingBottom: 16 }}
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
      <Input label={t('finance.recurring_name')} value={form.name} onChangeText={form.setName} placeholder="Alquiler" editable={!isReadOnly} />

      <OptionChipGroup
        label={t('finance.kind')}
        value={form.kind}
        onChange={(value) => form.setKind(value as UseRecurringFormReturn['kind'])}
        options={[
          { value: 'expense', label: t('finance.kind_expense') },
          { value: 'income', label: t('finance.kind_income') },
        ]}
        selectedTint={accentColor}
      />

      <Input label={t('finance.amount')} value={form.amount} onChangeText={form.setAmount} placeholder="500" keyboardType="decimal-pad" editable={!isReadOnly} />

      <OptionChipGroup
        label={t('finance.frequency')}
        value={form.frequency}
        onChange={(value) => form.setFrequency(value as RecurringFrequency)}
        options={FREQUENCY_OPTIONS}
        selectedTint={accentColor}
      />

      {needsDayOfWeek && (
        <OptionChipGroup
          label={t('finance.day_of_week')}
          value={form.dayOfWeek}
          onChange={form.setDayOfWeek}
          options={DAY_OF_WEEK_OPTIONS}
          selectedTint={accentColor}
        />
      )}

      {needsDaysOfMonth && (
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

      {needsDayOfMonth && (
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

      {needsInterval && (
        <Input
          label={t('finance.interval')}
          value={form.interval}
          onChangeText={form.setInterval}
          placeholder="2"
          keyboardType="number-pad"
          editable={!isReadOnly}
        />
      )}

      {needsMonthOfYear && (
        <OptionChipGroup
          label={t('finance.month_of_year')}
          value={form.monthOfYear}
          onChange={form.setMonthOfYear}
          options={MONTH_OPTIONS}
          selectedTint={accentColor}
        />
      )}

      {accounts && accounts.length > 0 && (
        <OptionChipGroup
          label={t('finance.account')}
          value={form.accountId ?? ''}
          onChange={(value) => form.setAccountId(value as any)}
          options={accounts.map((acc) => ({ value: acc.id, label: acc.name }))}
          showChevron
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
        />
      )}

      {form.isEditing && form.isOwned && (
        <View style={{ marginTop: 12 }}>
          <Button
            label={form.isDeleting ? t('common.loading') : t('finance.delete_recurring_action')}
            variant="danger"
            onPress={handleDeletePress}
            disabled={form.isDeleting}
            fullWidth
          />
        </View>
      )}

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
