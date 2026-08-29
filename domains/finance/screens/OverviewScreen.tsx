import { useResponsiveLayout } from '@/shared/hooks';
import { t } from '@/i18n';
import { Body, ScreenSkeleton, StatCard, StatIcon } from '@/shared/ui/components';
import { DataCardSection } from '@/shared/ui/components/DataCard';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BudgetCalendarView, FinanceDatePicker } from '../components';
import { devFinanceLog } from '../devLog';
import { useFinanceOverview, useMonthlyPlanning, useOpenBillingCycles } from '../hooks';
import { formatFinanceAmount, formatFinanceMonthLabel, formatFinanceSignedAmount } from '../utils';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

export function OverviewScreen() {
  const readyMarked = useRef(false);
  const { colors } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const statCardStyle = [styles.statCard, singleColumn ? { width: '100%' as const } : { width: '48%' as const }];

  const overview = useFinanceOverview();
  const { hasData, isLoading, summary, netWorth, checkingBalance, savingsBalance, investmentBalance, loansTotalRemaining, loansMonthlyPayment, recurringBudget, recurringActual, availableAfterObligations } = overview;

  useEffect(() => {
    if (!readyMarked.current && hasData && !isLoading) { readyMarked.current = true; markPerformanceOnce('finance.overview-ready') }
    if (!__DEV__) return;
    devFinanceLog('route_finance_mount');
    return () => devFinanceLog('route_finance_unmount');
  }, [hasData, isLoading]);

  // Sum of all open credit-card cycles' running totals in the active
  // scope. Each cycle's `amount` is the denormalized counter maintained
  // by applyTransactionToCreditCardCycle
  // (convex/finance/cycleAccumulation.ts). Replaces the legacy
  // `summary.creditExpense` field (which summed transactions in the
  // current calendar month and pre-dated the billing-cycle feature).
  const { cycles: openCycles, isResolved: areCyclesResolved } = useOpenBillingCycles();
  const creditCycleAccrued = openCycles.reduce((sum, c) => sum + c.amount, 0);
  const placeholder = '—';
  const amount = (value: number) => hasData ? formatFinanceAmount(value) : placeholder;
  const signedAmount = (value: number) => hasData ? formatFinanceSignedAmount(value) : placeholder;
  const [helpStat, setHelpStat] = useState<string | null>(null);
  const [calendarVisible, setCalendarVisible] = useState(false);
  const monthlyPlanning = useMonthlyPlanning(overview.monthKey);
  const activeHelp = helpStat
    ? ({
        checking: { title: t('finance.balance_checking'), body: t('finance.balance_checking_help') },
        available: { title: t('finance.balance_checking_net'), body: t('finance.balance_available_help') },
        savings: { title: t('finance.balance_savings'), body: t('finance.balance_savings_help') },
        investments: { title: t('finance.balance_investments'), body: t('finance.balance_investments_help') },
        income: { title: t('finance.income'), body: t('finance.income_help') },
        expense: { title: t('finance.expense'), body: t('finance.expense_help') },
        credit: { title: t('finance.credit_expense'), body: t('finance.credit_expense_help') },
        fijos: { title: t('finance.fixed_costs'), body: t('finance.fixed_costs_help') },
        recurring_budget: { title: t('finance.recurring_budget'), body: t('finance.recurring_budget_help') },
        recurring_actual: { title: t('finance.recurring_actual'), body: t('finance.recurring_actual_help') },
        loans_total: { title: t('finance.loans_total'), body: t('finance.loans_total_help') },
        loans_monthly: { title: t('finance.loans_monthly'), body: t('finance.loans_monthly_help') },
      } as Record<string, { title: string; body: string }>)[helpStat]
    : null;

  if (isLoading && !hasData) return <ScreenSkeleton rows={3} />;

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
              <Text style={{ color: netWorth < 0 ? colors.danger : colors.text }}>
                {signedAmount(netWorth)}
              </Text>
            </Text>
          </View>
          <View style={styles.balanceGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🏦" />}
              label={t('finance.balance_checking').toUpperCase()}
               value={signedAmount(checkingBalance)}
              valueColor={checkingBalance < 0 ? colors.danger : undefined}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('checking'), accessibilityLabel: t('finance.balance_checking_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="💵" />}
              label={t('finance.balance_checking_net').toUpperCase()}
               value={signedAmount(availableAfterObligations)}
              valueColor={availableAfterObligations < 0 ? colors.danger : undefined}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('available'), accessibilityLabel: t('finance.balance_available_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🐷" />}
              label={t('finance.balance_savings').toUpperCase()}
               value={signedAmount(savingsBalance)}
              valueColor={savingsBalance < 0 ? colors.danger : undefined}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('savings'), accessibilityLabel: t('finance.balance_savings_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📈" />}
              label={t('finance.balance_investments').toUpperCase()}
               value={signedAmount(investmentBalance)}
              valueColor={investmentBalance < 0 ? colors.danger : undefined}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('investments'), accessibilityLabel: t('finance.balance_investments_help') }}
            />
          </View>
        </DataCardSection>

        <DataCardSection style={styles.monthCard} density="compact">
          <View style={styles.sectionHeader}>
            <TouchableOpacity onPress={() => setCalendarVisible(true)} accessibilityRole="button" accessibilityLabel={t('finance.open_month_calendar')}>
              <Body style={[styles.sectionLabel, { color: colors.primary }]}>{t('finance.month').toUpperCase()} ▸</Body>
            </TouchableOpacity>
          </View>
          <View style={styles.statGrid}>
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📥" />}
              label={t('finance.income').toUpperCase()}
               value={hasData ? formatFinanceAmount(summary?.effectiveIncome ?? summary?.income ?? 0) : placeholder}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('income'), accessibilityLabel: t('finance.income_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📤" />}
              label={t('finance.expense').toUpperCase()}
               value={hasData ? formatFinanceAmount(summary?.effectiveExpense ?? summary?.expense ?? 0) : placeholder}
              valueColor={colors.danger}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('expense'), accessibilityLabel: t('finance.expense_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="💳" />}
              label={t('finance.credit_expense').toUpperCase()}
               value={areCyclesResolved ? formatFinanceAmount(creditCycleAccrued) : placeholder}
              valueColor={colors.primary}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('credit'), accessibilityLabel: t('finance.credit_expense_help') }}
            />
            {overview.isToday ? (
              <StatCard density="compact" leading={<StatIcon emoji="☕" />} label={t('finance.today_expenses').toUpperCase()} value={amount(overview.todayExpenses)} valueColor={overview.todayExpenses > 0 ? colors.danger : undefined} labelNumberOfLines={2} valueNumberOfLines={2} cardStyle={statCardStyle} contentAlign="center" />
            ) : overview.selectedDayExpenses > 0 ? (
              <StatCard density="compact" leading={<StatIcon emoji="☕" />} label={t('finance.selected_day_expenses').toUpperCase()} value={amount(overview.selectedDayExpenses)} valueColor={overview.selectedDayExpenses > 0 ? colors.danger : undefined} labelNumberOfLines={2} valueNumberOfLines={2} cardStyle={statCardStyle} contentAlign="center" />
            ) : null}
            <StatCard
              density="compact"
              leading={<StatIcon emoji="🔥" />}
              label={t('finance.fixed_costs').toUpperCase()}
               value={hasData ? formatFinanceAmount(summary?.effectiveFijos ?? 0) : placeholder}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('fijos'), accessibilityLabel: t('finance.fixed_costs_help') }}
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
               value={amount(loansTotalRemaining)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('loans_total'), accessibilityLabel: t('finance.loans_total_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="📅" />}
              label={t('finance.loans_monthly').toUpperCase()}
               value={amount(loansMonthlyPayment)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('loans_monthly'), accessibilityLabel: t('finance.loans_monthly_help') }}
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
               value={amount(recurringBudget)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('recurring_budget'), accessibilityLabel: t('finance.recurring_budget_help') }}
            />
            <StatCard
              density="compact"
              leading={<StatIcon emoji="✅" />}
              label={t('finance.recurring_actual').toUpperCase()}
               value={amount(recurringActual)}
              labelNumberOfLines={2}
              valueNumberOfLines={2}
              cardStyle={statCardStyle}
              contentAlign="center"
              infoAction={{ onPress: () => setHelpStat('recurring_actual'), accessibilityLabel: t('finance.recurring_actual_help') }}
            />
          </View>
        </DataCardSection>

      <Sheet
        visible={helpStat !== null}
        onClose={() => setHelpStat(null)}
        title={activeHelp?.title ?? ''}
        mode="single"
        footerActions={{ action: { label: t('common.close'), onPress: () => setHelpStat(null) } }}
      >
        <Body color="subtext">{activeHelp?.body ?? ''}</Body>
      </Sheet>
      <Sheet visible={calendarVisible} onClose={() => setCalendarVisible(false)} title={t('finance.monthly_calendar')} subtitle={formatFinanceMonthLabel(overview.monthKey, 'long')} mode="single" scrollable maxHeight={700} footerActions={{ action: { label: t('common.close'), onPress: () => setCalendarVisible(false) } }}>
        {monthlyPlanning.isLoading && !monthlyPlanning.model ? <ScreenSkeleton rows={5} showHeader={false} /> : monthlyPlanning.error ? <Body color="danger" accessibilityRole="alert">{resolveErrorMessage(monthlyPlanning.error)}</Body> : monthlyPlanning.model ? <BudgetCalendarView model={monthlyPlanning.model} /> : <Body color="subtext">{t('finance.monthly_planning_empty')}</Body>}
      </Sheet>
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
