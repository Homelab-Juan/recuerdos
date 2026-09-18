import { t } from '@/i18n';
import { Badge, Body, Caption, EmptyState } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import React from 'react';
import { Pressable, View } from 'react-native';

import { formatFinanceAmount } from '../utils';
import { useLoanList, type LoanListRow } from '../hooks/useLoanDetail';

function rateTypeLabel(rateType: LoanListRow['rateType']): string {
  switch (rateType) {
    case 'fixed':
      return t('finance.loan_kind_fixed');
    case 'variable':
      return t('finance.loan_kind_variable');
    case 'mixed':
      return t('finance.loan_kind_mixed');
  }
}

function LoanRowCard({ loan, onPress }: { loan: LoanListRow; onPress: () => void }) {
  const { colors } = useTheme();
  const completed = loan.completedAt !== undefined;
  const pct = Math.round(Math.max(0, Math.min(1, loan.progress)) * 100);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={loan.name}
      className="border-border bg-card"
      style={{ borderRadius: 12, padding: 14, gap: 8, opacity: 1 }}
    >
      <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap' }}>
        <Body style={{ fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
          {loan.name}
        </Body>
        <Badge
          tone={completed ? 'success' : 'neutral'}
          label={completed ? t('finance.loan_completed') : rateTypeLabel(loan.rateType)}
        />
      </View>

      <View className="bg-border" style={{ height: 6, borderRadius: 3, overflow: 'hidden' }}>
        <View
          style={{
            height: '100%',
            width: `${pct}%`,
            borderRadius: 3,
            backgroundColor: colors.primary,
          }}
        />
      </View>

      <View className="flex-row justify-between" style={{ gap: 8 }}>
        <Caption color="subtext" numberOfLines={1}>
          {t('finance.loan_cuota')} {formatFinanceAmount(loan.currentInstallment)}
        </Caption>
        <Caption color="subtext" numberOfLines={1}>
          {t('finance.loan_remaining_principal')} {formatFinanceAmount(loan.remainingPrincipal)}
        </Caption>
      </View>
    </Pressable>
  );
}

export function LoansScreen() {
  const router = useRouter();
  const { isLoading, loans } = useLoanList();

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  if (loans.length === 0) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ padding: 16, marginTop: 24 }}>
          <EmptyState title={t('finance.no_loans')} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <View style={{ gap: 10, paddingVertical: 4 }}>
        {loans.map((loan) => (
          <LoanRowCard
            key={loan.loanId}
            loan={loan}
            onPress={() => router.push(`/finance/loans/${loan.loanId}`)}
          />
        ))}
        <View style={{ height: 24 }} />
      </View>
    </Screen>
  );
}
