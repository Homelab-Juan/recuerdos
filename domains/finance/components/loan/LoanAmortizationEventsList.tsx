import { getLocale, t } from '@/i18n';
import { Body, Micro } from '@/shared/ui/components';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';

import type { AmortizationEvent } from '../../hooks/useLoanDetail';

type LoanAmortizationEventsListProps = {
  events: AmortizationEvent[];
};

function formatCurrency(amount: number): string {
  const locale = getLocale();
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function strategyLabel(s: AmortizationEvent['strategy']): string {
  return s === 'reduce_installment'
    ? t('finance.amortization_strategy_installment')
    : t('finance.amortization_strategy_term');
}

export function LoanAmortizationEventsList({ events }: LoanAmortizationEventsListProps) {
  const { colors } = useTheme();

  if (events.length === 0) {
    return (
      <Body style={{ fontSize: 12, opacity: 0.6, paddingVertical: 8 }}>
        {t('finance.no_loans')}
      </Body>
    );
  }

  return (
    <View style={{ gap: 6 }}>
      {events.map((event) => {
        const feeAmount =
          event.fee.type === 'percentage'
            ? (event.amount * event.fee.value) / 100
            : event.fee.value;
        return (
          <Card key={event._id} density="compact">
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Micro color="subtext">{event.dayKey}</Micro>
                <Body style={{ fontWeight: '600' }}>{formatCurrency(event.amount)}</Body>
                <Micro color="subtext">{strategyLabel(event.strategy)}</Micro>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                {event.type === 'full' ? (
                  <Body style={{ fontSize: 12, color: colors.success ?? colors.text, fontWeight: '600' }}>
                    {t('finance.amortization_type_full')}
                  </Body>
                ) : null}
                {feeAmount > 0 ? (
                  <Micro color="subtext">+ {formatCurrency(feeAmount)}</Micro>
                ) : null}
              </View>
            </View>
          </Card>
        );
      })}
    </View>
  );
}
