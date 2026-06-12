import { t } from '@/i18n';
import { Body, Caption, Micro, StatCard, ThemedCard, ThemedFrame, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { StyleSheet, Text, View } from 'react-native';
import { FinanceMonthNavigator } from '../components';
import { useFinanceOverview } from '../hooks';
import { formatFinanceAmount, formatFinanceSignedAmount } from '../utils';
import { useEffect } from 'react';
import { devFinanceLog } from '../devLog';

export function OverviewScreen() {
  const { colors } = useTheme();

  useEffect(() => {
    if (!__DEV__) return;
    devFinanceLog('route_finance_mount');
    return () => devFinanceLog('route_finance_unmount');
  }, []);

  const overview = useFinanceOverview();
  const { isLoading, summary, netWorth, netMonthly, todayExpenses } = overview;

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  const balanceBg = colors.card;
  const balanceFg = colors.text;

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <ThemedFrame>
        <FinanceMonthNavigator
          year={overview.year}
          month={overview.month}
          onPrevMonth={overview.handlePrev}
          onNextMonth={overview.handleNext}
          onPrevYear={() => overview.setYear(overview.year - 1)}
          onNextYear={() => overview.setYear(overview.year + 1)}
          onSelectMonth={(m) => overview.setMonth(m)}
          onSelectYear={(y) => overview.setYear(y)}
          onGoToCurrentMonth={() => {
            const now = new Date();
            overview.setYear(now.getFullYear());
            overview.setMonth(now.getMonth() + 1);
          }}
        />
        <ThemedCard style={styles.balanceCard} contentStyle={[styles.balanceCardContent, { backgroundColor: balanceBg }]}> 
          <Micro style={[styles.balanceLabel, { color: colors.subtext }]}>{t('finance.total_balance').toUpperCase()}</Micro>
          <TitleXL style={[styles.balanceAmount, { color: balanceFg }]}>{formatFinanceAmount(netWorth)}</TitleXL>
          <View style={styles.balanceRow}>
            <View style={[styles.balanceSub, { backgroundColor: colors.background }]}>
              <Caption style={[styles.balanceSubLabel, { color: colors.subtext }]}>{t('finance.monthly_net')}</Caption>
              <Body style={[styles.balanceSubValue, { color: netMonthly >= 0 ? colors.success : colors.danger }]}>
                {formatFinanceSignedAmount(netMonthly)}
              </Body>
            </View>
            <View style={[styles.balanceSub, { backgroundColor: colors.background, marginLeft: 12 }]}>
              <Caption style={[styles.balanceSubLabel, { color: colors.subtext }]}>{t('finance.today_expenses')}</Caption>
              <Body style={[styles.balanceSubValue, { color: colors.danger }]}>
                {todayExpenses > 0 ? formatFinanceSignedAmount(-todayExpenses) : formatFinanceAmount(0)}
              </Body>
            </View>
          </View>
        </ThemedCard>

        <View style={styles.statGrid}>
          <StatCard
            leading={<Text style={styles.statIcon}>💚</Text>}
            label={t('finance.income').toUpperCase()}
            value={formatFinanceAmount(summary?.income ?? 0)}
            cardStyle={styles.statCard}
          />
          <StatCard
            leading={<Text style={styles.statIcon}>🔴</Text>}
            label={t('finance.expense').toUpperCase()}
            value={formatFinanceAmount(summary?.expense ?? 0)}
            valueColor={colors.danger}
            cardStyle={styles.statCard}
          />
          <StatCard
            leading={<Text style={styles.statIcon}>💳</Text>}
            label={t('finance.credit_expense').toUpperCase()}
            value={formatFinanceAmount(summary?.creditExpense ?? 0)}
            valueColor={colors.primary}
            cardStyle={styles.statCard}
          />
          <StatCard
            leading={<Text style={styles.statIcon}>💙</Text>}
            label={t('finance.savings').toUpperCase()}
            value={formatFinanceAmount(summary?.savings ?? 0)}
            cardStyle={styles.statCard}
          />
          <StatCard
            leading={<Text style={styles.statIcon}></Text>}
            label={t('finance.loans').toUpperCase()}
            value={formatFinanceAmount(summary?.loanPayments ?? 0)}
            cardStyle={styles.statCard}
          />
        </View>
      </ThemedFrame>
    </Screen>
  );
}

const styles = StyleSheet.create({
  balanceCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 20,
  },
  balanceCardContent: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 20,
    borderRadius: 20,
  },
  balanceLabel: {
    letterSpacing: 1,
    marginBottom: 6,
  },
  balanceAmount: {
    letterSpacing: -1,
    marginBottom: 20,
  },
  balanceRow: { flexDirection: 'row' },
  balanceSub: {
    flex: 1,
    borderRadius: 12,
    padding: 12,
  },
  balanceSubLabel: {
    marginBottom: 4,
  },
  balanceSubValue: {
    fontWeight: '700',
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: 12,
    marginBottom: 20,
    gap: 8,
  },
  statCard: {
    width: '47%',
    flexGrow: 1,
  },
  statIcon: {
    fontSize: 24,
  },
});
