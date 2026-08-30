import { t } from '@/i18n';
import { Badge, Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatFinanceAmount } from '../../utils';
import type { AccountFundingRow, MonthlyPlanningModel } from '../../utils/monthlyPlanning';

function getAccountTypeLabel(type?: string): string | null {
  if (!type) return null;
  if (type === 'checking') return t('finance.account_type_checking');
  if (type === 'savings') return t('finance.account_type_savings');
  if (type === 'investment') return t('finance.account_type_investment');
  if (type === 'credit') return t('finance.account_type_credit');
  return type;
}

export function MonthlyFundingView({ model }: { model: MonthlyPlanningModel }) {
  const { colors } = useTheme();

  const sortedAccounts = useMemo(() => {
    return Object.entries(model.byAccount).sort(([, a], [, b]) => {
      if (b.monthlyRequired !== a.monthlyRequired) {
        return b.monthlyRequired - a.monthlyRequired;
      }
      if (b.transferNeeded !== a.transferNeeded) {
        return b.transferNeeded - a.transferNeeded;
      }
      return a.name.localeCompare(b.name);
    });
  }, [model.byAccount]);

  const allFunded = model.totals.transferNeeded <= 0;

  return (
    <View accessibilityRole="summary" style={styles.container}>
      {/* Top Summary Card */}
      <View style={[styles.summaryCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <View style={styles.summaryCol}>
          <Caption color="subtext">{t('finance.monthly_required')}</Caption>
          <Body style={styles.summaryTotalAmount}>
            {formatFinanceAmount(model.totals.monthlyRequired)}
          </Body>
        </View>

        <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />

        <View style={styles.summaryCol}>
          <Caption color="subtext">{t('finance.monthly_transfer_needed')}</Caption>
          <View style={styles.transferRow}>
            <Body
              style={[
                styles.summaryTotalAmount,
                { color: allFunded ? colors.success : colors.primary },
              ]}
            >
              {formatFinanceAmount(model.totals.transferNeeded)}
            </Body>
            {allFunded ? (
              <Badge tone="success" label={t('finance.all_funded')} />
            ) : null}
          </View>
        </View>
      </View>

      {/* Account Cards List */}
      <View style={styles.list}>
        {sortedAccounts.map(([id, row]: [string, AccountFundingRow]) => {
          const typeLabel = getAccountTypeLabel(row.type);
          const needsTransfer = row.transferNeeded > 0;

          return (
            <View
              key={id}
              style={[
                styles.accountCard,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                },
              ]}
              accessibilityRole="summary"
              accessibilityLabel={t('finance.monthly_account_summary', {
                account: row.name,
                balance: formatFinanceAmount(row.currentBalance),
                required: formatFinanceAmount(row.monthlyRequired),
                transfer: formatFinanceAmount(row.transferNeeded),
              })}
            >
              {/* Card Header: Name + Badges */}
              <View style={styles.cardHeader}>
                <View style={styles.headerLeft}>
                  <Body style={styles.accountName}>{row.name}</Body>
                  {typeLabel ? (
                    <Badge
                      tone={row.isCredit ? 'primary' : 'neutral'}
                      label={typeLabel}
                    />
                  ) : null}
                </View>

                {row.isCredit && row.parentAccountName ? (
                  <View style={[styles.autoDebitPill, { backgroundColor: colors.surface }]}>
                    <Caption color="subtext" style={styles.autoDebitText}>
                      {t('finance.credit_auto_debit', { account: row.parentAccountName })}
                    </Caption>
                  </View>
                ) : null}
              </View>

              {/* Card Metrics Grid */}
              <View style={styles.metricsGrid}>
                {/* 1. Saldo actual */}
                <View style={styles.metricCell}>
                  <Caption color="subtext">{t('finance.current_balance')}</Caption>
                  <Body style={styles.metricValue}>
                    {formatFinanceAmount(row.currentBalance)}
                  </Body>
                </View>

                {/* 2. Necesario este mes */}
                <View
                  style={styles.metricCell}
                  accessible
                  accessibilityLabel={t('finance.monthly_required_value', {
                    amount: formatFinanceAmount(row.monthlyRequired),
                  })}
                >
                  <Caption color="subtext">{t('finance.monthly_required')}</Caption>
                  <Body
                    style={[
                      styles.metricValue,
                      row.monthlyRequired > 0 && { fontWeight: '700' },
                    ]}
                  >
                    {formatFinanceAmount(row.monthlyRequired)}
                  </Body>
                </View>

                {/* 3. Enviar a esta cuenta */}
                <View
                  style={styles.metricCell}
                  accessible
                  accessibilityLabel={t('finance.send_to_account_value', {
                    amount: formatFinanceAmount(row.transferNeeded),
                  })}
                >
                  <Caption color="subtext">{t('finance.send_to_account')}</Caption>
                  <View style={styles.transferValueRow}>
                    <Body
                      style={[
                        styles.metricValue,
                        {
                          color: needsTransfer
                            ? colors.primary
                            : row.isCredit
                              ? colors.subtext
                              : colors.success,
                          fontWeight: needsTransfer ? '700' : '500',
                        },
                      ]}
                    >
                      {formatFinanceAmount(row.transferNeeded)}
                    </Body>
                  </View>
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {/* Unallocated Expenses Callout */}
      {model.unallocated.monthlyRequired > 0 ? (
        <View
          style={[
            styles.unallocatedCard,
            { borderColor: colors.border, backgroundColor: colors.card },
          ]}
        >
          <View style={styles.unallocatedHeader}>
            <Badge tone="danger" label="!" />
            <Body style={styles.accountName}>{t('finance.unallocated_planned')}</Body>
          </View>
          <Body style={[styles.metricValue, { fontWeight: '700' }]}>
            {formatFinanceAmount(model.unallocated.monthlyRequired)}
          </Body>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryDivider: {
    width: 1,
    height: 36,
    marginHorizontal: 12,
  },
  summaryTotalAmount: {
    fontSize: 20,
    fontWeight: '700',
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  list: {
    gap: 10,
  },
  accountCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  accountName: {
    fontSize: 16,
    fontWeight: '700',
  },
  autoDebitPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  autoDebitText: {
    fontSize: 12,
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 2,
  },
  metricValue: {
    fontSize: 14,
    marginTop: 2,
  },
  transferValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  unallocatedCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  unallocatedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
