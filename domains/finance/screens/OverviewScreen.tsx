import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, Micro, StatCard, ThemedCard, ThemedFrame, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { FinanceScopeSelector, FinanceTransactionRow } from '../components';
import { useFinanceOverview } from '../hooks';
import { formatFinanceAmount, formatFinanceSignedAmount } from '../utils';

export function OverviewScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  const overview = useFinanceOverview();
  const { isLoading, summary, netWorth, netMonthly, todayExpenses, recentTransactions } = overview;

  const showEmpty = !isLoading && recentTransactions.length === 0;

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  const balanceBg = colors.text;
  const balanceFg = colors.background;
  const balanceSubBg = colors.subtext + '33';

return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <View style={styles.scopeSelectorWrap}>
          <FinanceScopeSelector />
        </View>

      <ThemedFrame>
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
        {showEmpty ? (
          <View style={styles.emptyContainer}>
            <EmptyState
              title={t('finance.no_transactions')}
              actionLabel={t('finance.add_transaction')}
              onAction={() => router.navigate('/finance/movimientos')}
            />
          </View>
        ) : (
          recentTransactions.map((transaction) => (
            <FinanceTransactionRow key={transaction.tx.id} {...transaction} />
          ))
        )}
      </ThemedCard>
      </ThemedFrame>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scopeSelectorWrap: {
    marginHorizontal: 16,
    marginBottom: 12,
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
  loadingCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    minHeight: 150,
  },
  loadingContent: {
    alignItems: 'center',
    gap: 12,
    padding: 24,
  },
  emptyContainer: {
    padding: 8,
  },
});
