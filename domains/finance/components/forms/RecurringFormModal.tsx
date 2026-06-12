import { t } from '@/i18n';
import { Body, Button, Chip, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useMemo, useState } from 'react';
import { Alert, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import type { UseRecurringFormReturn } from '../../hooks/useRecurringForm';
import { OptionChipGroup } from './OptionChipGroup';

type RecurringFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseRecurringFormReturn;
  accounts?: { id: string; name: string }[];
  categories?: { id: string; name: string }[];
};

export function RecurringFormModal({ visible, onClose, form, accounts, categories }: RecurringFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(600, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;
  const [showTimePicker, setShowTimePicker] = useState(false);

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
    if (isReadOnly) return t('finance.shared_recurring');
    return t('finance.edit_recurring');
  };

  const handleHourChange = (_event: unknown, date?: Date) => {
    setShowTimePicker(Platform.OS === 'ios');
    if (date) {
      form.setHour(String(date.getHours()).padStart(2, '0'));
    }
  };

  const timePickerDate = useMemo(() => {
    const d = new Date();
    d.setHours(Number.parseInt(form.hour, 10) || 9, 0, 0, 0);
    return d;
  }, [form.hour]);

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

      <View style={{ gap: 6 }}>
        <Body color="subtext" style={{ letterSpacing: 1 }}>{t('finance.hour')}</Body>
        <Pressable
          onPress={() => !isReadOnly && setShowTimePicker(true)}
          disabled={isReadOnly}
          style={{
            borderWidth: 2,
            borderColor: colors.border,
            borderRadius: 12,
            backgroundColor: colors.card,
            paddingHorizontal: 12,
            paddingVertical: 11,
            minHeight: 44,
            justifyContent: 'center',
          }}
        >
          <Body style={{ color: colors.text, fontWeight: '600' }}>{form.hour}:00</Body>
        </Pressable>
        {showTimePicker && (
          <DateTimePicker
            mode="time"
            value={timePickerDate}
            onChange={handleHourChange}
            accentColor={colors.primary}
          />
        )}
      </View>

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
