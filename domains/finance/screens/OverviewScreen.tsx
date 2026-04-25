import { t } from '@/i18n';
import { Body, Button, Caption, Micro, StatCard, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FinanceMonthNavigator, FinanceScopeSelector, FinanceTransactionRow } from '../components';
import { useFinanceOverviewData } from '../hooks';
import { formatFinanceAmount, formatFinanceSignedAmount } from '../utils';

export function OverviewScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const pad = (n: number) => String(n).padStart(2, '0');
  const monthKey = `${year}-${pad(month)}`;

  const { summary, netWorth, netMonthly, todayExpenses, recentTransactions, monthLabel } =
    useFinanceOverviewData(monthKey);

  const handlePrev = () => {
    if (month === 1) { setMonth(12); setYear((y) => y - 1); }
    else setMonth((m) => m - 1);
  };
  const handleNext = () => {
    if (month === 12) { setMonth(1); setYear((y) => y + 1); }
    else setMonth((m) => m + 1);
  };

  const balanceBg = colors.text;
  const balanceFg = colors.background;
  const balanceSubBg = colors.subtext + '33';

  return (
    <Screen scrollable safeAreaEdges={['left', 'right', 'bottom']}>
      <View style={styles.header}>
        <View>
          <TitleXL style={styles.pageTitle}>{t('finance.title')}</TitleXL>
          <Caption color="subtext" style={styles.pageSubtitle}>{monthLabel}</Caption>
        </View>
        <FinanceMonthNavigator monthKey={monthKey} onPrev={handlePrev} onNext={handleNext} />
      </View>
      <View style={styles.scopeSelectorWrap}>
        <FinanceScopeSelector />
      </View>

      <ThemedCard style={styles.balanceCard} contentStyle={[styles.balanceCardContent, { backgroundColor: balanceBg }]}> 
        <Micro style={[styles.balanceLabel, { color: balanceFg + 'AA' }]}>{t('finance.total_balance').toUpperCase()}</Micro>
        <TitleXL style={[styles.balanceAmount, { color: balanceFg }]}>{formatFinanceAmount(netWorth)}</TitleXL>
        <View style={styles.balanceRow}>
          <View style={[styles.balanceSub, { backgroundColor: balanceSubBg }]}>
            <Caption style={[styles.balanceSubLabel, { color: balanceFg + 'AA' }]}>{t('finance.monthly_net')}</Caption>
            <Body style={[styles.balanceSubValue, { color: netMonthly >= 0 ? colors.successSoft : colors.dangerSoft }]}>
              {formatFinanceSignedAmount(netMonthly)}
            </Body>
          </View>
          <View style={[styles.balanceSub, { backgroundColor: balanceSubBg, marginLeft: 12 }]}>
            <Caption style={[styles.balanceSubLabel, { color: balanceFg + 'AA' }]}>{t('finance.today_expenses')}</Caption>
            <Body style={[styles.balanceSubValue, { color: colors.dangerSoft }]}>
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
          leading={<Text style={styles.statIcon}>💙</Text>}
          label={t('finance.savings').toUpperCase()}
          value={formatFinanceAmount(summary?.savings ?? 0)}
          cardStyle={styles.statCard}
        />
        <StatCard
          leading={<Text style={styles.statIcon}>🟡</Text>}
          label={t('finance.loans').toUpperCase()}
          value={formatFinanceAmount(summary?.loanPayments ?? 0)}
          cardStyle={styles.statCard}
        />
      </View>

      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recent').toUpperCase()}</Micro>
        <Button label={t('finance.view_all')} variant="secondary" fullWidth={false} onPress={() => router.navigate('/finance/movimientos')} />
      </View>

      <ThemedCard style={styles.txList}>
        {recentTransactions.length === 0 ? (
          <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_transactions')}</Caption>
        ) : null}
        {recentTransactions.map((transaction) => (
          <FinanceTransactionRow key={transaction.tx.id} {...transaction} />
        ))}
      </ThemedCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 16,
  },
  scopeSelectorWrap: {
    marginHorizontal: 16,
    marginBottom: 12,
  },
  pageTitle: {},
  pageSubtitle: {
    marginTop: 2,
  },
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
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  txList: {
    marginHorizontal: 16,
    marginBottom: 24,
  },
  emptyText: {
    padding: 24,
  },
});
