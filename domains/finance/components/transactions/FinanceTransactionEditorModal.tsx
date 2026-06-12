import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Trash2 } from 'lucide-react-native';
import React from 'react';
import { Alert, Platform, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';

import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { devFinanceLog } from '../../devLog';
import { FinanceAmountField } from '../forms/FinanceAmountField';
import { OptionChipGroup } from '../forms/OptionChipGroup';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'saving' | 'loan_payment' | 'initial_balance';

const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'saving', 'loan_payment', 'initial_balance'];

function getKindLabel(kind: FinanceKindFull): string {
  switch (kind) {
    case 'income':
      return t('finance.kind_income');
    case 'expense':
      return t('finance.kind_expense');
    case 'transfer':
      return t('finance.kind_transfer');
    case 'saving':
      return t('finance.kind_saving');
    case 'loan_payment':
      return t('finance.kind_loan_payment');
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
};

export function FinanceTransactionEditorModal({ visible, onClose, form, allowInitialBalance = false }: FinanceTransactionEditorModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [showDatePicker, setShowDatePicker] = React.useState(false);

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(320, windowHeight - 24);
  const title = form.editingId ? t('finance.edit_transaction') : t('finance.add_transaction');
  const submitLabel = form.editingId ? t('common.save') : t('finance.save_transaction');

  const handleSubmit = async () => {
    devFinanceLog('modal_submit_clicked', { editingId: form.editingId, kind: form.kind, amountText: form.amountText });
    const success = await form.onSubmit();
    devFinanceLog('modal_submit_result', { success, editingId: form.editingId });
    if (success) {
      devFinanceLog('modal_closing', { reason: 'submit_success' });
      onClose();
    }
  };

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_transaction_title'),
      t('finance.delete_transaction_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_transaction_action'),
          style: 'destructive',
          onPress: async () => {
            const ok = await form.handleDelete();
            if (ok) onClose();
          },
        },
      ],
    );
  };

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
  }, [visible]);

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
    }
  }, [visible]);

  const accountOptions = form.accounts.map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = form.parentCategories.map((c) => ({ value: c.id, label: c.name }));
  const toAccountOptions = form.accounts
    .filter((a) => a.id !== form.accountId)
    .map((a) => ({ value: a.id, label: a.name }));

  return (
    <SharedEditorModal
      visible={visible}
      title={title}
      onClose={onClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={{ gap: 16, paddingTop: 16, paddingBottom: 16 }}
      footer={(
        <View style={styles.footer}>
          <View style={styles.footerButton}>
            <Button label={t('common.cancel')} variant="secondary" onPress={onClose} fullWidth />
          </View>
          <View style={styles.footerButton}>
            <Button label={submitLabel} variant="primary" onPress={() => void handleSubmit()} disabled={form.isSubmitting} fullWidth />
          </View>
        </View>
      )}
    >
      <View style={[styles.section, styles.amountSection]}>
        <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
      </View>

      <View style={styles.section}>
        <Body color="subtext" style={styles.fieldLabel}>{t('finance.name').toUpperCase()}</Body>
        <TextInput
          style={[styles.fieldInput, { borderColor: colors.border, backgroundColor: colors.card, color: colors.text, fontWeight: '600', paddingVertical: 0, textAlignVertical: 'center' }]}
          value={form.name}
          onChangeText={form.setName}
          placeholder="Descripción"
          placeholderTextColor={colors.subtext}
        />
      </View>

      <View style={styles.section}>
        <OptionChipGroup
          label={t('finance.kind').toUpperCase()}
          value={form.kind}
          onChange={(value) => form.setKind(value as FinanceKindFull)}
          options={ALL_KINDS.filter((kind) => kind !== 'initial_balance' || allowInitialBalance).map((kind) => ({
            value: kind,
            label: getKindLabel(kind),
          }))}
          chipMinHeight={32}
          chipPaddingHorizontal={10}
          chipPaddingVertical={6}
        />
      </View>

      <View style={styles.section}>
        <Body color="subtext" style={styles.fieldLabel}>{t('finance.day_key').toUpperCase()}</Body>
        <TouchableOpacity
          style={[
            styles.fieldInput,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
              justifyContent: 'center',
            },
          ]}
          onPress={() => setShowDatePicker((v) => !v)}
          activeOpacity={0.75}
        >
          <Text style={[styles.fieldInputText, { color: form.dayKey ? colors.text : colors.subtext }]}>
            {form.dayKey ? formatDisplayDate(form.dayKey) : t('health.select_date')}
          </Text>
        </TouchableOpacity>

        {showDatePicker ? (
          <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <DateTimePicker
              value={form.dayKey ? dayKeyToDate(form.dayKey) : new Date()}
              mode="date"
              display={Platform.OS === 'ios' ? 'inline' : 'default'}
              themeVariant="light"
              accentColor={colors.primary}
              style={styles.calendarPicker}
              onChange={(event, selected) => {
                if (Platform.OS !== 'ios') setShowDatePicker(false);
                if (selected && event.type !== 'dismissed') {
                  form.setDayKey(toDayKey(selected));
                }
              }}
            />
            {Platform.OS === 'ios' ? (
              <TouchableOpacity
                style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
                onPress={() => setShowDatePicker(false)}
              >
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{t('keyboard.done')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>

      {accountOptions.length > 0 && (
        <View style={styles.section}>
          <OptionChipGroup
            label={t('finance.account').toUpperCase()}
            value={form.accountId ?? ''}
            onChange={(value) => form.setAccountId(value as Id<'finance_accounts'>)}
            options={accountOptions}
            chipMinHeight={32}
            chipPaddingHorizontal={10}
            chipPaddingVertical={6}
          />
        </View>
      )}

      {categoryOptions.length > 0 && form.kind !== 'initial_balance' && (
        <View style={styles.section}>
          <OptionChipGroup
            label={t('finance.category').toUpperCase()}
            value={form.categoryId ?? ''}
            onChange={(value) => form.setCategoryText(value as Id<'finance_categories'>)}
            options={categoryOptions}
            chipMinHeight={32}
            chipPaddingHorizontal={10}
            chipPaddingVertical={6}
          />
        </View>
      )}

      {form.kind === 'transfer' && toAccountOptions.length > 0 ? (
        <View style={styles.section}>
          <OptionChipGroup
            label={t('finance.to_account').toUpperCase()}
            value={form.toAccountId ?? ''}
            onChange={(value) => form.setToAccountId(value as Id<'finance_accounts'>)}
            options={toAccountOptions}
            chipMinHeight={32}
            chipPaddingHorizontal={10}
            chipPaddingVertical={6}
          />
        </View>
      ) : null}

      {form.editingId && form.kind !== 'initial_balance' && (
        <View style={styles.deleteSection}>
          <Button
            leftIcon={<Trash2 size={16} />}
            label={t('common.delete')}
            variant="danger"
            onPress={handleDeletePress}
            disabled={form.isSubmitting}
            fullWidth
          />
        </View>
      )}

      {form.error ? <Body style={[styles.errorText, { color: colors.danger }]}>{form.error}</Body> : null}
    </SharedEditorModal>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
    borderRadius: 12,
    padding: 6,
    marginBottom: 4,
  },
  amountSection: {
    paddingVertical: 0,
    marginBottom: 0,
  },
  deleteSection: {
    marginTop: 12,
  },
  fieldLabel: {
    letterSpacing: 1,
    fontWeight: '700',
    fontSize: 13,
    marginBottom: 2,
  },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
  },
  fieldInputText: {
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
  },
  footerButton: {
    flex: 1,
  },
  errorText: {
    marginTop: 2,
    fontWeight: '600',
  },
  pickerContainer: {
    borderRadius: 14,
    borderWidth: 1.5,
    overflow: 'hidden',
    paddingBottom: 8,
    alignItems: 'center',
  },
  calendarPicker: {
    width: '100%',
  },
  donePill: {
    alignSelf: 'flex-end',
    borderWidth: 1.5,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginTop: 4,
    marginRight: 12,
  },
});
