import { useResponsiveLayout } from '@/hooks';
import { t } from '@/i18n';
import { Body, StatCard, StatIcon } from '@/ui/components';
import { DataCardSection } from '@/ui/components/DataCard';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FinanceDatePicker } from '../components';
import { devFinanceLog } from '../devLog';
import { useFinanceOverview } from '../hooks';
import { formatFinanceAmount } from '../utils';

export function OverviewScreen() {
  const { colors } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const statCardStyle = [styles.statCard, singleColumn ? { width: '100%' as const } : { width: '48%' as const }];

  useEffect(() => {
    if (!__DEV__) return;
    devFinanceLog('route_finance_mount');
    return () => devFinanceLog('route_finance_unmount');
  }, []);

  const overview = useFinanceOverview();
  const { isLoading, summary, netWorth, checkingBalance, savingsBalance, investmentBalance, loansTotalRemaining, loansMonthlyPayment, recurringBudget, recurringActual, availableAfterObligations } = overview;

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <View style={styles.monthNavWrapper}>
        <FinanceDatePicker
          selectedDate={overview.selectedDate}
          onDateChange={overview.setSelectedDate}
          onPrevDay={overview.handlePrevDay}
          onNextDay={overview.handleNextDay}
          onPrevMonth={overview.handlePrevMonth}
          onNextMonth={overview.handleNextMonth}
          onGoToToday={overview.goToToday}
        />
      </View>
        <DataCardSection style={styles.totalCard} density="compact">
          <View style={styles.totalHeader}>
            <Body style={[styles.totalLabel, { color: colors.subtext }]}>{t('finance.total').toUpperCase()}</Body>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.totalAmount, { color: colors.text }]}
            >
              {formatFinanceAmount(netWorth)}
            </Text>
          </View>
          <View style={styles.balanceGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🏦" />}
              label={t('finance.balance_checking').toUpperCase()}
              value={formatFinanceAmount(checkingBalance)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="💵" />}
              label={t('finance.balance_checking_net').toUpperCase()}
              value={formatFinanceAmount(availableAfterObligations)}
              valueColor={availableAfterObligations < 0 ? colors.danger : undefined}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🐷" />}
              label={t('finance.balance_savings').toUpperCase()}
              value={formatFinanceAmount(savingsBalance)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📈" />}
              label={t('finance.balance_investments').toUpperCase()}
              value={formatFinanceAmount(investmentBalance)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
          </View>
        </DataCardSection>

        <DataCardSection style={styles.monthCard} density="compact">
          <View style={styles.sectionHeader}>
            <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('finance.month').toUpperCase()}</Body>
          </View>
          <View style={styles.statGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📥" />}
              label={t('finance.income').toUpperCase()}
              value={formatFinanceAmount(summary?.effectiveIncome ?? summary?.income ?? 0)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📤" />}
              label={t('finance.expense').toUpperCase()}
              value={formatFinanceAmount(summary?.effectiveExpense ?? summary?.expense ?? 0)}
              valueColor={colors.danger}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="💳" />}
              label={t('finance.credit_expense').toUpperCase()}
              value={formatFinanceAmount(summary?.creditExpense ?? 0)}
              valueColor={colors.primary}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            {/*
             * TODO(finance/credit-card-cycle, follow-up from Phase 5):
             * Add a second credit-card StatCard here showing the OPEN
             * cycle's running total (the "card payment accrued this
             * cycle" figure). The data is already maintained by the
             * accumulation hook (convex/finance/cycleAccumulation.ts):
             * each credit account has at most one open cycle with
             * `cycleStatus === "open"` identified by the
             * by_creditAccountId_cycleStatus index.
             *
             * Required to wire it up:
             *   1. convex/finance/billingCyclesQueries.ts (new file):
             *      `listOpenBillingCycles(scopeArgs)` — query that
             *      returns `{ accountId, accountName, amount,
             *      cycleStartDayKey, cycleEndDayKey, closeAtMs }[]`
             *      for the active scope.
             *   2. domains/finance/hooks/useOpenBillingCycles.ts
             *      (new hook): useCachedQuery wrapping the above.
             *   3. Add the StatCard here, fed from the hook.
             *   4. The i18n key `finance.credit_card_cycle_accrued`
             *      ("Accrued this cycle" / "Acumulado del ciclo") is
             *      already present in i18n/{en,es}.ts.
             *
             * The follow-up is intentionally deferred from the
             * initial feature ship because:
             *   - The badge (TransactionAttributeBadge.tsx) already
             *     surfaces the cycle attribution at the transaction
             *     level, which covers the common "did this count?"
             *     question.
             *   - The cycle amount is the denormalized counter
             *     maintained by applyTransactionToCreditCardCycle;
             *     a read query is a small wire-up, not new logic.
             */}
            {overview.isToday ? (
              <StatCard
                density="compact"
                leading={<StatIcon emoji="☕" />}
                label={t('finance.today_expenses').toUpperCase()}
                value={formatFinanceAmount(overview.todayExpenses)}
                valueColor={overview.todayExpenses > 0 ? colors.danger : undefined}
                labelNumberOfLines={2}
                valueNumberOfLines={2}
                cardStyle={statCardStyle}
                contentAlign="center"
              />
            ) : overview.selectedDayExpenses > 0 ? (
              <StatCard
                density="compact"
                leading={<StatIcon emoji="☕" />}
                label="GASTOS DEL DÍA"
                value={formatFinanceAmount(overview.selectedDayExpenses)}
                valueColor={overview.selectedDayExpenses > 0 ? colors.danger : undefined}
                labelNumberOfLines={2}
                valueNumberOfLines={2}
                cardStyle={statCardStyle}
                contentAlign="center"
              />
            ) : null}
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🔥" />}
              label={t('finance.fixed_costs').toUpperCase()}
              value={formatFinanceAmount(summary?.effectiveFijos ?? 0)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
          </View>
        </DataCardSection>

        <DataCardSection style={styles.monthCard} density="compact">
          <View style={styles.sectionHeader}>
            <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('finance.loans_total_label').toUpperCase()}</Body>
          </View>
          <View style={styles.statGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="💰" />}
              label={t('finance.loans_total').toUpperCase()}
              value={formatFinanceAmount(loansTotalRemaining)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📅" />}
              label={t('finance.loans_monthly').toUpperCase()}
              value={formatFinanceAmount(loansMonthlyPayment)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
          </View>
        </DataCardSection>

        <DataCardSection style={styles.monthCard} density="compact">
          <View style={styles.sectionHeader}>
            <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('finance.recurring_title').toUpperCase()}</Body>
          </View>
          <View style={styles.statGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📋" />}
              label={t('finance.recurring_budget').toUpperCase()}
              value={formatFinanceAmount(recurringBudget)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="✅" />}
              label={t('finance.recurring_actual').toUpperCase()}
              value={formatFinanceAmount(recurringActual)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
            />
          </View>
        </DataCardSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthNavWrapper: {
    marginHorizontal: 12,
    marginBottom: 12,
  },
  totalCard: {
    marginHorizontal: 12,
    marginBottom: 12,
    borderRadius: 16,
  },
  totalHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    rowGap: 4,
    columnGap: 8,
    paddingHorizontal: 8,
    paddingTop: 0,
    paddingBottom: 6,
  },
  totalLabel: {
    letterSpacing: 1,
  },
  totalAmount: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.5,
    flexShrink: 1,
  },
  balanceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    paddingBottom: 4,
    gap: 6,
  },
  monthCard: {
    marginHorizontal: 12,
    marginBottom: 12,
    borderRadius: 16,
  },
  sectionHeader: {
    paddingHorizontal: 8,
    paddingTop: 0,
    paddingBottom: 6,
  },
  sectionLabel: {
    letterSpacing: 1,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    paddingBottom: 4,
    gap: 6,
  },
  statCard: {
    width: '48%',
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
