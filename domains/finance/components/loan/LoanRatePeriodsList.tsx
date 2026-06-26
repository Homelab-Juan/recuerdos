import { t } from '@/i18n';
import { Body, Micro } from '@/shared/ui/components';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';

import type { LoanTranche } from '../../hooks/useLoanDetail';

type LoanRatePeriodsListProps = {
  tranches: LoanTranche[];
};

export function LoanRatePeriodsList({ tranches }: LoanRatePeriodsListProps) {
  const { colors } = useTheme();

  if (tranches.length === 0) {
    return (
      <Body style={{ fontSize: 12, opacity: 0.6, paddingVertical: 8 }}>
        {t('finance.no_loans')}
      </Body>
    );
  }

  return (
    <View style={{ gap: 6 }}>
      {tranches.map((tranche, idx) => (
        <Card key={`${tranche.startDate}-${idx}`} density="compact">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View>
              <Micro color="subtext">{tranche.startDate}</Micro>
              <Body style={{ fontWeight: '600' }}>{tranche.rate}%</Body>
            </View>
            <Micro color="subtext">
              {idx === 0 ? t('finance.loan_kind_fixed') : t('finance.loan_rate_review')}
            </Micro>
          </View>
        </Card>
      ))}
    </View>
  );
}
