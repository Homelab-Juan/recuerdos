import { getLocale, t } from '@/i18n';
import { Body, Micro } from '@/shared/ui/components';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import React, { useMemo } from 'react';
import { View } from 'react-native';

import type { AmortizationEvent } from '../../hooks/useLoanDetail';

type LoanInterestByYearChartProps = {
  /**
   * The interest breakdown by year, from
   * `getLoanDetail.interestBreakdown.byYear`.
   */
  interestByYear: Record<string, { interest: number; principal: number; installments: number }>;
  /**
   * The total fee amount across all amortization events. Used to
   * surface the year-level fee split (derived from
   * `amortizationEvents`).
   */
  feeTotal: number;
  /**
   * Amortization events, used to derive per-year fees (since
   * `getLoanDetail` doesn't return per-year fees directly).
   */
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

export function LoanInterestByYearChart({
  interestByYear,
  feeTotal,
  events,
}: LoanInterestByYearChartProps) {
  const { colors } = useTheme();

  // Derive per-year fees from the amortization events. This mirrors
  // the engine contract: each event's fee amount = amount * (percentage
  // value / 100) for percentage fees, or the fixed value for fixed
  // fees. The hook in useLoanInterestBreakdown.ts also computes this;
  // we keep the computation here to keep LoanDetailScreen's
  // useLoanDetail-only contract (no separate ad-hoc queries in
  // sub-components).
  const feesByYear = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const event of events) {
      const amount =
        event.fee.type === 'percentage'
          ? (event.amount * event.fee.value) / 100
          : event.fee.value;
      if (amount <= 0) continue;
      const year = event.dayKey.slice(0, 4);
      out[year] = (out[year] ?? 0) + amount;
    }
    return out;
  }, [events]);

  const years = Object.keys(interestByYear).sort();

  if (years.length === 0 && feeTotal === 0) {
    return (
      <Body style={{ fontSize: 12, opacity: 0.6, paddingVertical: 8 }}>
        {t('finance.no_loans')}
      </Body>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      <Body style={{ fontSize: 13, fontWeight: '600' }}>
        {t('finance.loan_interest_by_year')}
      </Body>
      {years.length > 0 ? (
        <View style={{ gap: 4 }}>
          {years.map((year) => {
            const bucket = interestByYear[year];
            return (
              <Card key={year} density="compact">
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Body style={{ fontWeight: '600' }}>{year}</Body>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Body style={{ fontWeight: '600' }}>{formatCurrency(bucket.interest)}</Body>
                    <Micro color="subtext">
                      {bucket.installments} {t('finance.months_short')}
                    </Micro>
                  </View>
                </View>
              </Card>
            );
          })}
        </View>
      ) : null}

      <Body style={{ fontSize: 13, fontWeight: '600', marginTop: 8 }}>
        {t('finance.loan_fees_by_year')}
      </Body>
      {Object.keys(feesByYear).length > 0 ? (
        <View style={{ gap: 4 }}>
          {Object.keys(feesByYear)
            .sort()
            .map((year) => (
              <Card key={year} density="compact">
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Body style={{ fontWeight: '600' }}>{year}</Body>
                  <Body style={{ fontWeight: '600' }}>{formatCurrency(feesByYear[year])}</Body>
                </View>
              </Card>
            ))}
        </View>
      ) : (
        <Body style={{ fontSize: 12, opacity: 0.6 }}>—</Body>
      )}

      <View
        style={{
          backgroundColor: colors.card,
          borderRadius: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          marginTop: 4,
        }}
      >
        <Body style={{ fontSize: 11, color: colors.subtext, fontStyle: 'italic' }}>
          {t('finance.loan_fee_disclaimer')}
        </Body>
      </View>
    </View>
  );
}
