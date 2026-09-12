import { t } from '@/i18n';
import { Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { TimePickerField } from '@/shared/ui/components/sheets/TimePickerField';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { Split } from 'lucide-react-native';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { FinanceAmountField } from '../forms/FinanceAmountField';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'initial_balance';

const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'initial_balance'];

function getKindLabel(kind: FinanceKindFull): string {
  switch (kind) {
    case 'income': return t('finance.kind_income');
    case 'expense': return t('finance.kind_expense');
    case 'transfer': return t('finance.kind_transfer');
    case 'initial_balance': return t('finance.kind_initial_balance');
    default: return kind;
  }
}

type TransactionFormFieldsProps = {
  form: UseTransactionFormReturn;
  allowInitialBalance: boolean;
  receiptCapture: React.ReactNode;
  receiptStatus: React.ReactNode;
  showSplitBodyButton: boolean;
  onSplitPress: () => void;
};

export function TransactionFormFields({
  form,
  allowInitialBalance,
  receiptCapture,
  receiptStatus,
  showSplitBodyButton,
  onSplitPress,
}: TransactionFormFieldsProps) {
  // useTheme remainder: lucide icon color + Input placeholderTextColor take
  // string values, not vars.
  const { colors } = useTheme();

  return (
    <>
      <SheetSection topGap={EDITOR_SECTION_GAP}>
        <View style={styles.amountRow}>
          {receiptCapture ? <View style={styles.receiptButtonWrapper}>{receiptCapture}</View> : null}
          <View style={styles.amountFieldWrapper}>
            <View style={styles.amountField}>
              <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />
            </View>
          </View>
          {showSplitBodyButton ? (
            <View style={styles.splitButtonWrapper}>
              <Pressable
                onPress={onSplitPress}
                disabled={form.isSubmitting}
                accessibilityLabel={t('finance.split_this_transaction')}
                style={({ pressed }) => [
                  styles.splitButton,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
                className="border-border bg-card"
              >
                <Split size={20} color={colors.primary ?? colors.text} />
              </Pressable>
            </View>
          ) : null}
        </View>
      </SheetSection>

      <SheetSection label={t('finance.name').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <Input value={form.name} onChangeText={form.setName} placeholder={t('finance.name')} placeholderTextColor={colors.subtext} />
      </SheetSection>

      <SheetSection label={t('finance.kind').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <ChipGroup<FinanceKindFull>
          options={ALL_KINDS.filter((kind) => kind !== 'initial_balance' || allowInitialBalance).map((kind) => ({ value: kind, label: getKindLabel(kind) }))}
          value={form.kind}
          onChange={(value) => form.setKind(value)}
        />
      </SheetSection>

      {receiptStatus}

      <SheetSection label={t('finance.day_key').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <DatePickerField value={form.dayKey} onChange={form.setDayKey} />
      </SheetSection>

      <SheetSection label={t('finance.transaction_time').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
        <TimePickerField value={form.transactionTime} onChange={form.setTransactionTime} />
      </SheetSection>
    </>
  );
}

const EDITOR_SECTION_GAP = 14;

const styles = StyleSheet.create({
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 8, position: 'relative' as const, minHeight: 64 },
  amountFieldWrapper: { position: 'absolute' as const, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  amountField: {},
  splitButtonWrapper: { position: 'absolute' as const, right: 0, top: 0, bottom: 0, alignItems: 'flex-end', justifyContent: 'center' },
  splitButton: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  receiptButtonWrapper: { position: 'absolute' as const, left: 0, top: 0, bottom: 0, alignItems: 'flex-start', justifyContent: 'center', zIndex: 2 },
});
