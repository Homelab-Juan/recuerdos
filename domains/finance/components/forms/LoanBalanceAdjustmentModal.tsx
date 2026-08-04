import { t } from '@/i18n';
import { loanBalanceAdjustmentRepository } from '@/lib/repositories';
import type { LoanId, UserId } from '@/lib/types/branded';
import { Body, Caption, Input } from '@/shared/ui/components';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useTheme } from '@/shared/ui/theme';
import { toDayKey } from '@/shared/utils/dateUtils';
import React, { useState } from 'react';
import { View } from 'react-native';

type LoanBalanceAdjustmentModalProps = {
  visible: boolean;
  onClose: () => void;
  loanId: LoanId;
  userId: UserId;
  loanStartDate: string;
  calculatedBalance: number;
  onSaved: () => void;
};

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function LoanBalanceAdjustmentModal({
  visible,
  onClose,
  loanId,
  userId,
  loanStartDate,
  calculatedBalance,
  onSaved,
}: LoanBalanceAdjustmentModalProps) {
  const { colors } = useTheme();
  const [dayKey, setDayKey] = useState(toDayKey(new Date()));
  const [bankBalance, setBankBalance] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const reset = () => {
    setDayKey(toDayKey(new Date()));
    setBankBalance('');
    setReason('');
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const save = async () => {
    const parsed = Number.parseFloat(bankBalance.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError(t('finance.loan_balance_adjustment_invalid'));
      return;
    }
    const today = toDayKey(new Date());
    if (dayKey < loanStartDate || dayKey > today) {
      setError(t('finance.loan_balance_adjustment_date_invalid'));
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await loanBalanceAdjustmentRepository.create({
        userId,
        loanId,
        dayKey,
        bankBalance: parsed,
        reason,
      });
      onSaved();
      close();
    } catch {
      setError(t('finance.loan_balance_adjustment_error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const parsedBalance = Number.parseFloat(bankBalance.replace(',', '.'));
  const difference = Number.isFinite(parsedBalance) ? parsedBalance - calculatedBalance : null;

  return (
    <Sheet
      visible={visible}
      onClose={close}
      mode="edit"
      title={t('finance.loan_balance_adjustment_title')}
      error={error}
      footerActions={{
        cancel: { onPress: close },
        save: {
          onPress: () => void save(),
          label: isSubmitting ? t('common.loading') : t('common.save'),
          disabled: isSubmitting,
        },
      }}
    >
      <Caption color="subtext">
        {t('finance.loan_balance_adjustment_description')}
      </Caption>

      <SheetSection label={t('finance.loan_balance_adjustment_date')}>
        <DatePickerField value={dayKey} onChange={setDayKey} />
      </SheetSection>

      <SheetSection label={t('finance.loan_balance_adjustment_bank_balance')}>
        <Input
          value={bankBalance}
          onChangeText={setBankBalance}
          placeholder={calculatedBalance.toFixed(2)}
          keyboardType="decimal-pad"
          rightAddon="€"
        />
      </SheetSection>

      <SheetSection label={t('finance.loan_balance_adjustment_reason')}>
        <Input value={reason} onChangeText={setReason} placeholder={t('finance.loan_balance_adjustment_reason_placeholder')} />
      </SheetSection>

      <View style={{ backgroundColor: colors.cardAlt, borderRadius: 12, padding: 12, gap: 4 }}>
        <Body>{t('finance.loan_balance_adjustment_calculated', { amount: formatCurrency(calculatedBalance) })}</Body>
        {difference !== null ? (
          <Body>{t('finance.loan_balance_adjustment_difference', { amount: formatCurrency(difference) })}</Body>
        ) : null}
      </View>
    </Sheet>
  );
}
