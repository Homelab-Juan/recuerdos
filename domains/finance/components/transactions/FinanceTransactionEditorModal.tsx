import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Caption, Chip, Micro, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';

import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { FinanceAmountField } from '../forms/FinanceAmountField';

type AccountOption = {
  id: Id<'finance_accounts'>;
  name: string;
};

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'saving' | 'loan_payment';

const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'saving', 'loan_payment'];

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
    default:
      return kind;
  }
}

type FinanceTransactionEditorModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseTransactionFormReturn;
  accounts: AccountOption[];
};

function KindChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Chip selected={active} onPress={onPress} style={styles.chip}>
      <Caption style={styles.chipText}>{label}</Caption>
    </Chip>
  );
}

export function FinanceTransactionEditorModal({ visible, onClose, form, accounts }: FinanceTransactionEditorModalProps) {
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
    const success = await form.onSubmit();
    if (success) {
      onClose();
    }
  };

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
    }
  }, [visible]);

  return (
    <SharedEditorModal
      visible={visible}
      title={title}
      onClose={onClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={{ gap: 12 }}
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
      <View style={styles.section}>
        <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
      </View>

      <View style={styles.section}>
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.kind').toUpperCase()}</Micro>
        <View style={styles.chipRow}>
          {ALL_KINDS.map((kind) => (
            <KindChip key={kind} label={getKindLabel(kind)} active={form.kind === kind} onPress={() => form.setKind(kind)} />
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.day_key').toUpperCase()}</Micro>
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
          <Text style={{ color: form.dayKey ? colors.text : colors.subtext, fontSize: 15 }}>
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

      <View style={styles.section}>
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.account').toUpperCase()}</Micro>
        <Pressable
          style={[
            styles.fieldInput,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
              justifyContent: 'center',
            },
          ]}
          onPress={form.handleAccountCycle}
        >
          <Caption style={[styles.fieldInputText, { color: form.accountId ? colors.text : colors.subtext }]}>
            {form.selectedAccount?.name ?? t('finance.primary_account')}
          </Caption>
        </Pressable>
      </View>

      <View style={styles.section}>
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.category').toUpperCase()}</Micro>
        <TextInput
          value={form.categoryText}
          onChangeText={form.setCategoryText}
          style={[
            styles.fieldInput,
            {
              color: colors.text,
              borderColor: colors.border,
              backgroundColor: colors.card,
            },
          ]}
          placeholder={t('finance.category_placeholder')}
          placeholderTextColor={colors.subtext}
        />
      </View>

      {form.kind === 'transfer' ? (
        <View style={styles.section}>
          <Micro color="subtext" style={styles.fieldLabel}>{t('finance.to_account').toUpperCase()}</Micro>
          <Pressable
            style={[
              styles.fieldInput,
              {
                borderColor: colors.border,
                backgroundColor: colors.card,
                justifyContent: 'center',
              },
            ]}
            onPress={form.handleToAccountCycle}
          >
            <Caption style={[styles.fieldInputText, { color: form.toAccountId ? colors.text : colors.subtext }]}>
              {accounts.find((account) => account.id === form.toAccountId)?.name ?? t('finance.select_account')}
            </Caption>
          </Pressable>
        </View>
      ) : null}

      {form.error ? <Body style={[styles.errorText, { color: colors.danger }]}>{form.error}</Body> : null}
    </SharedEditorModal>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    marginRight: 0,
  },
  chipText: {
    textTransform: 'capitalize',
  },
  fieldLabel: {
    letterSpacing: 1,
  },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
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
