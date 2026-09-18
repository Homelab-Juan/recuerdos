import { t } from '@/i18n';
import { Body, Micro } from '@/shared/ui/components';
import { Card } from '@/shared/ui/components/Card';
import React from 'react';
import { View } from 'react-native';

import type { LoanScheduleRow } from '../../hooks/useLoanDetail';
import { formatFinanceAmount } from '../../utils';

type LoanScheduleListProps = {
  rows: LoanScheduleRow[];
};

function statusLabel(status: LoanScheduleRow['status']): string {
  switch (status) {
    case 'imported':
      return t('finance.loan_schedule_status_imported');
    case 'paid':
      return t('finance.loan_schedule_status_paid');
    case 'upcoming':
      return t('finance.loan_schedule_status_upcoming');
  }
}

function statusColor(status: LoanScheduleRow['status']): 'subtext' | 'success' | 'primary' {
  switch (status) {
    case 'imported':
      return 'subtext';
    case 'paid':
      return 'success';
    case 'upcoming':
      return 'primary';
  }
}

export function LoanScheduleList({ rows }: LoanScheduleListProps) {
  if (rows.length === 0) {
    return (
      <Body style={{ fontSize: 12, opacity: 0.6, paddingVertical: 8 }}>
        {t('finance.loan_schedule_empty')}
      </Body>
    );
  }

  return (
    <View style={{ gap: 6 }}>
      {rows.map((row) => (
        <Card key={row.k} density="compact">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Micro color="subtext">
                {t('finance.loan_schedule_row', { k: row.k })} · {row.dayKey}
              </Micro>
              <Body style={{ fontWeight: '600' }}>{formatFinanceAmount(row.amount)}</Body>
            </View>
            <Body color={statusColor(row.status)} style={{ fontSize: 12, fontWeight: '600' }}>
              {statusLabel(row.status)}
            </Body>
          </View>
        </Card>
      ))}
    </View>
  );
}
