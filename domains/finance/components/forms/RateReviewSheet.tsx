import { t } from '@/i18n';
import { Body, Input } from '@/shared/ui/components';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import React from 'react';

import type { UseRateReviewFormReturn } from '../../hooks/useRateReviewForm';

type RateReviewSheetProps = {
  visible: boolean;
  onClose: () => void;
  form: UseRateReviewFormReturn;
  /**
   * The loan's current rate, shown next to the new-rate input as a
   * reference (e.g. "Current: 3%   New: ____").
   */
  currentRate: number;
};

export function RateReviewSheet({ visible, onClose, form, currentRate }: RateReviewSheetProps) {
  return (
    <Sheet
      visible={visible}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      mode="edit"
      title={t('finance.loan_rate_review')}
      error={form.error ?? null}
      footerActions={{
        cancel: { onPress: onClose },
        save: {
          onPress: () => void form.handleSubmit().then((ok) => ok && onClose()),
          label: form.isSubmitting ? t('common.loading') : t('common.save'),
          disabled: form.isSubmitting,
        },
      }}
    >
      <SheetSection label={t('finance.day_key')}>
        <DatePickerField value={form.reviewDayKey} onChange={form.setReviewDayKey} />
      </SheetSection>

      <SheetSection label={t('finance.loan_interest_rate')}>
        <Input
          value={form.newRate}
          onChangeText={form.setNewRate}
          placeholder={String(currentRate)}
          keyboardType="decimal-pad"
          rightAddon="%"
        />
        <Body style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>
          {currentRate}%
        </Body>
      </SheetSection>

      <SheetSection label={t('finance.loan_next_review_date')}>
        <DatePickerField
          value={form.nextReviewDate}
          onChange={form.setNextReviewDate}
        />
        <Body style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>
          ({t('finance.loan_no_next_review')})
        </Body>
      </SheetSection>
    </Sheet>
  );
}
