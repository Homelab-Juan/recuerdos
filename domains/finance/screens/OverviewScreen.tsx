import { t } from '@/i18n';
import {
  Body,
  Button,
  Caption,
  DataCard,
  DataCardSection,
  IconButton,
  Micro,
  ScreenSkeleton,
  TitleM,
} from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import {
  ArrowRight,
  Calendar,
  Info,
  Landmark,
  Receipt,
  Wallet,
} from 'lucide-react-native';
import { BudgetCalendarView, FinanceDatePicker } from '../components';
import { devFinanceLog } from '../devLog';
import { toMonthKey, useFinanceDashboard, useMonthlyPlanning, useOpenBillingCycles } from '../hooks';
import { formatFinanceAmount, formatFinanceMonthLabel, formatFinanceRelativeDay, formatFinanceSignedAmount, formatFinanceTransactionAmount } from '../utils';
import type { FinanceTransactionRowItem } from '../types/finance.types';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

export function OverviewScreen() {
  const readyMarked = useRef(false);
  // useTheme remainder: lucide icon `color` props take strings, not vars.
  const { colors } = useTheme();
  const router = useRouter();

  const overview = useOverviewMonth();
  const { hasData, isLoading, summary, netWorth, checkingBalance, savingsBalance, investmentBalance, loansTotalRemaining, loansMonthlyPayment, recurringBudget, recurringActual, availableAfterObligations, recentTransactions, upcomingRecurrings, unreadLoanNotifications, loans } = useFinanceDashboard(overview.monthKey);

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
  const savingsAndInvestments = savingsBalance + investmentBalance;
  const monthIncome = hasData ? (summary?.effectiveIncome ?? summary?.income ?? 0) : 0;
  const monthExpense = hasData ? (summary?.effectiveExpense ?? summary?.expense ?? 0) : 0;
  const monthBudgetConsumedPct = clampPercent(monthExpense, monthIncome);
  const monthOverBudget = monthIncome > 0 && monthExpense > monthIncome;
  const recurringConsumedPct = clampPercent(recurringActual, recurringBudget);
  const recurringOverBudget = recurringBudget > 0 && recurringActual > recurringBudget;
  const [helpStat, setHelpStat] = useState<string | null>(null);
  const [calendarVisible, setCalendarVisible] = useState(false);
  const monthlyPlanning = useMonthlyPlanning(overview.monthKey);
  // DA2 (FULL_UI_AUDIT_FINDINGS.md §6.1, proposal §6.2): desktop renders the
  // full dashboard in a 62/38 two-column layout; narrow viewports render the
  // mobile summary (SALDO TOTAL + Disponible, month burn line, last 3
  // movements, Ver todo drill-in). Large-font mode keeps the full stacked
  // content on either width.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);
  const recentRows = recentTransactions.slice(0, 3);
  const activeHelp = helpStat
    ? ({
        checking: { title: t('finance.balance_checking'), body: t('finance.balance_checking_help') },
        available: { title: t('finance.balance_checking_net'), body: t('finance.balance_available_help') },
        income: { title: t('finance.income'), body: t('finance.income_help') },
        expense: { title: t('finance.expense'), body: t('finance.expense_help') },
        credit: { title: t('finance.credit_expense'), body: t('finance.credit_expense_help') },
        loans_total: { title: t('finance.loans_total'), body: t('finance.loans_total_help') },
        loans_monthly: { title: t('finance.loans_monthly'), body: t('finance.loans_monthly_help') },
        recurring_actual: { title: t('finance.recurring_actual'), body: t('finance.recurring_actual_help') },
      } as Record<string, { title: string; body: string }>)[helpStat]
    : null;

  function clampPercent(numerator: number, denominator: number): number {
    if (denominator <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((numerator / denominator) * 100)));
  }

  if (isLoading && !hasData) return <ScreenSkeleton rows={3} />;

  const monthNav = (
    <View style={styles.monthNavWrapper}>
      <FinanceDatePicker
        monthKey={overview.monthKey}
        onPrevMonth={overview.handlePrevMonth}
        onNextMonth={overview.handleNextMonth}
        onPrevYear={overview.handlePrevYear}
        onNextYear={overview.handleNextYear}
      />
    </View>
  );

  const heroCard = (
    <DataCardSection style={styles.sectionCard} density="compact">
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={styles.iconBadge} className="bg-input-bg">
              <Wallet size={16} color={colors.primary} />
            </View>
            <TitleM style={styles.itemTitle}>{t('finance.total_balance').toUpperCase()}</TitleM>
          </View>
          <View style={styles.headerActions}>
            <IconButton
              icon={<Info size={14} />}
              tone="neutral"
              onPress={() => setHelpStat('checking')}
              accessibilityLabel={t('common.more_info_about', { name: t('finance.balance_checking') })}
              style={styles.actionButton}
            />
            <IconButton
              icon={<ArrowRight size={14} />}
              tone="neutral"
              onPress={() => router.push('/finance/accounts')}
              accessibilityLabel={t('finance.overview_view_accounts')}
              style={styles.actionButton}
            />
          </View>
        </View>
        <View style={styles.metricsGrid}>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.total').toUpperCase()}
            </Caption>
            <Body
              className={netWorth < 0 ? 'text-danger' : 'text-text'}
              style={[styles.metricValue, { fontWeight: '700' }]}
            >
              {signedAmount(netWorth)}
            </Body>
            <Micro color="subtext">
              {`${t('finance.balance_checking')} ${amount(checkingBalance)}`}
            </Micro>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.balance_checking_net').toUpperCase()}
            </Caption>
            <Body
              className={availableAfterObligations < 0 ? 'text-danger' : 'text-text'}
              style={[styles.metricValue, { fontWeight: '700' }]}
            >
              {signedAmount(availableAfterObligations)}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.balance_savings').toUpperCase()}
            </Caption>
            <Body className="text-success" style={[styles.metricValue, { fontWeight: '700' }]}>
              {signedAmount(savingsAndInvestments)}
            </Body>
            <Micro color="subtext">
              {`${t('finance.balance_savings')} ${amount(savingsBalance)} · ${t('finance.balance_investments')} ${amount(investmentBalance)}`}
            </Micro>
          </View>
        </View>
      </DataCardSection>
    );

    const monthCard = (
      <DataCardSection style={styles.sectionCard} density="compact">
        <TouchableOpacity
          onPress={() => setCalendarVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={t('finance.open_month_calendar')}
        >
          <View style={styles.cardHeader}>
            <View style={styles.headerLeft}>
              <View style={styles.iconBadge} className="bg-input-bg">
                <Calendar size={16} color={colors.primary} />
              </View>
              <TitleM style={styles.itemTitle}>{t('finance.month').toUpperCase()}</TitleM>
            </View>
          </View>
        </TouchableOpacity>
        <View style={styles.metricsGrid}>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.income').toUpperCase()}
            </Caption>
            <Body className="text-success" style={[styles.metricValue, { fontWeight: '700' }]}>
              {hasData ? formatFinanceAmount(monthIncome) : placeholder}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.expense').toUpperCase()}
            </Caption>
            <Body className="text-danger" style={[styles.metricValue, { fontWeight: '700' }]}>
              {hasData ? formatFinanceAmount(monthExpense) : placeholder}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.credit_expense').toUpperCase()}
            </Caption>
            <Body className="text-primary" style={[styles.metricValue, { fontWeight: '700' }]}>
              {areCyclesResolved ? formatFinanceAmount(creditCycleAccrued) : placeholder}
            </Body>
          </View>
        </View>
        <View style={styles.progressContainer}>
          <View className="bg-border" style={styles.track}>
            <View
              className={monthOverBudget ? 'bg-danger' : 'bg-primary'}
              style={[styles.bar, { width: `${monthBudgetConsumedPct}%` }]}
            />
          </View>
          <View style={styles.progressFooter}>
            <Caption color="subtext">
              {`${monthBudgetConsumedPct}% ${t('finance.overview_budget_consumed')}`}
            </Caption>
          </View>
        </View>
      </DataCardSection>
    );

    const loansCard = (
      <DataCardSection style={styles.sectionCard} density="compact">
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={styles.iconBadge} className="bg-input-bg">
              <Landmark size={16} color={colors.primary} />
            </View>
            <TitleM style={styles.itemTitle}>{t('finance.loans_total_label').toUpperCase()}</TitleM>
          </View>
          <View style={styles.headerActions}>
            <IconButton
              icon={<ArrowRight size={14} />}
              tone="neutral"
              onPress={() => router.push('/finance/recurrentes')}
              accessibilityLabel={t('finance.overview_view_loans')}
              style={styles.actionButton}
            />
          </View>
        </View>
        <View style={styles.metricsGrid}>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.loans_total').toUpperCase()}
            </Caption>
            <Body className="text-text" style={[styles.metricValue, { fontWeight: '700' }]}>
              {amount(loansTotalRemaining)}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.loans_monthly').toUpperCase()}
            </Caption>
            <Body className="text-danger" style={[styles.metricValue, { fontWeight: '700' }]}>
              {amount(loansMonthlyPayment)}
            </Body>
          </View>
        </View>
        {unreadLoanNotifications.length > 0 ? (
          <View style={styles.alertList}>
            <Caption color="subtext" style={styles.listCaption}>
              {t('finance.dashboard_loan_notifications').toUpperCase()}
            </Caption>
            {unreadLoanNotifications.slice(0, 3).map((notification) => (
              <View key={notification.id} style={styles.alertRow}>
                <Body style={styles.alertText} numberOfLines={1}>
                  {t('finance.dashboard_notification_text', {
                    loan: loans?.loans.find((loan) => loan.loanId === notification.loanId)?.name ?? t('finance.loan_singular'),
                  })}
                </Body>
                <Caption color="subtext">{formatFinanceRelativeDay(notification.dayKey)}</Caption>
              </View>
            ))}
          </View>
        ) : null}
      </DataCardSection>
    );

    const recurringCard = (
      <DataCardSection style={styles.sectionCard} density="compact">
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={styles.iconBadge} className="bg-input-bg">
              <Receipt size={16} color={colors.primary} />
            </View>
            <TitleM style={styles.itemTitle}>{t('finance.recurring_title').toUpperCase()}</TitleM>
          </View>
          <View style={styles.headerActions}>
            <IconButton
              icon={<ArrowRight size={14} />}
              tone="neutral"
              onPress={() => router.push('/finance/recurrentes')}
              accessibilityLabel={t('finance.overview_view_recurring')}
              style={styles.actionButton}
            />
          </View>
        </View>
        <View style={styles.metricsGrid}>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.recurring_budget').toUpperCase()}
            </Caption>
            <Body className="text-text" style={[styles.metricValue, { fontWeight: '700' }]}>
              {amount(recurringBudget)}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.recurring_actual').toUpperCase()}
            </Caption>
            <Body className="text-danger" style={[styles.metricValue, { fontWeight: '700' }]}>
              {amount(recurringActual)}
            </Body>
          </View>
        </View>
        <View style={styles.progressContainer}>
          <View className="bg-border" style={styles.track}>
            <View
              className={recurringOverBudget ? 'bg-danger' : 'bg-primary'}
              style={[styles.bar, { width: `${recurringConsumedPct}%` }]}
            />
          </View>
          <View style={styles.progressFooter}>
            <Caption color="subtext">
              {`${recurringConsumedPct}% ${t('finance.overview_recurring_budget_used')}`}
            </Caption>
          </View>
        </View>
        {upcomingRecurrings.length > 0 ? (
          <View style={styles.upcomingList}>
            <Caption color="subtext" style={styles.listCaption}>
              {t('finance.dashboard_upcoming').toUpperCase()}
            </Caption>
            {upcomingRecurrings.slice(0, 3).map((entry) => (
              <View key={entry.recurringId} style={styles.upcomingRow}>
                <Body style={styles.upcomingText} numberOfLines={1}>
                  {entry.name}
                </Body>
                <Caption color="subtext">{formatFinanceRelativeDay(entry.nextDayKey)}</Caption>
                <Body className="text-text" style={styles.upcomingAmount}>
                  {formatFinanceAmount(entry.amount)}
                </Body>
              </View>
            ))}
          </View>
        ) : null}
      </DataCardSection>
    );

  const helpSheet = (
    <Sheet
      visible={helpStat !== null}
      onClose={() => setHelpStat(null)}
      title={activeHelp?.title ?? ''}
      mode="single"
      footerActions={{ action: { label: t('common.close'), onPress: () => setHelpStat(null) } }}
    >
      <Body color="subtext">{activeHelp?.body ?? ''}</Body>
    </Sheet>
  );
  const calendarSheet = (
    <Sheet visible={calendarVisible} onClose={() => setCalendarVisible(false)} title={t('finance.monthly_calendar')} subtitle={formatFinanceMonthLabel(overview.monthKey, 'long')} mode="single" scrollable maxHeight={700} footerActions={{ action: { label: t('common.close'), onPress: () => setCalendarVisible(false) } }}>
      {monthlyPlanning.isLoading && !monthlyPlanning.model ? <ScreenSkeleton rows={5} showHeader={false} /> : monthlyPlanning.error ? <Body color="danger" accessibilityRole="alert">{resolveErrorMessage(monthlyPlanning.error)}</Body> : monthlyPlanning.model ? <BudgetCalendarView model={monthlyPlanning.model} /> : <Body color="subtext">{t('finance.monthly_planning_empty')}</Body>}
    </Sheet>
  );

  const fullStack = (
    <>
      {heroCard}
      {monthCard}
      {loansCard}
      {recurringCard}
    </>
  );

  if (isSummary && !showFull) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        {monthNav}
        <OverviewSummary
          netWorth={netWorth}
          availableAfterObligations={availableAfterObligations}
          monthBudgetConsumedPct={monthBudgetConsumedPct}
          monthOverBudget={monthOverBudget}
          recentRows={recentRows}
          hasData={hasData}
          signedAmount={signedAmount}
          router={router}
          onShowFull={() => setShowFull(true)}
        />
        {helpSheet}
        {calendarSheet}
      </Screen>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      {monthNav}
      {isSummary ? (
        <>
          <View style={styles.summaryToggleRow}>
            <Button
              label={t('finance.view_less')}
              variant="secondary"
              fullWidth={false}
              onPress={() => setShowFull(false)}
              accessibilityLabel={t('finance.view_less')}
            />
          </View>
          {fullStack}
        </>
      ) : isDesktop ? (
        <View style={styles.desktopWrap}>
          <View style={styles.desktopRow}>
            <View style={styles.desktopMain}>
              {heroCard}
              {monthCard}
            </View>
            <View style={styles.desktopRail}>
              {loansCard}
              {recurringCard}
            </View>
          </View>
        </View>
      ) : (
        fullStack
      )}
      {helpSheet}
      {calendarSheet}
    </Screen>
  );
}

// ─── DA2 mobile summary (UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md §6.2) ───
// Narrow viewports show, in order: ① SALDO TOTAL + Disponible; ② the month
// burn bar as one line; ③ the last 3 Movimientos rows (name + amount only —
// running balance and badges stay in the full Movimientos tab); ④ Ver todo,
// which expands the current full Resumen inline. Drill-in: a row opens the
// Movimientos tab; Ver cuentas / Ver préstamos / Ver planificación arrows
// stay in the full view.

type OverviewSummaryProps = {
  netWorth: number;
  availableAfterObligations: number;
  monthBudgetConsumedPct: number;
  monthOverBudget: boolean;
  recentRows: FinanceTransactionRowItem[];
  hasData: boolean;
  signedAmount: (value: number) => string;
  router: ReturnType<typeof useRouter>;
  onShowFull: () => void;
};

function OverviewSummary({
  netWorth,
  availableAfterObligations,
  monthBudgetConsumedPct,
  monthOverBudget,
  recentRows,
  hasData,
  signedAmount,
  router,
  onShowFull,
}: OverviewSummaryProps) {
  return (
    <>
      <DataCardSection style={styles.summaryCard} density="compact">
        <View style={styles.summaryMetrics}>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.total_balance').toUpperCase()}
            </Caption>
            <Body
              className={netWorth < 0 ? 'text-danger' : 'text-text'}
              style={[styles.summaryValue, { fontWeight: '700' }]}
            >
              {signedAmount(netWorth)}
            </Body>
          </View>
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.balance_checking_net').toUpperCase()}
            </Caption>
            <Body
              className={availableAfterObligations < 0 ? 'text-danger' : 'text-text'}
              style={[styles.summaryValue, { fontWeight: '700' }]}
            >
              {signedAmount(availableAfterObligations)}
            </Body>
          </View>
        </View>
        <View style={styles.progressContainer}>
          <View className="bg-border" style={styles.track}>
            <View
              className={monthOverBudget ? 'bg-danger' : 'bg-primary'}
              style={[styles.bar, { width: `${monthBudgetConsumedPct}%` }]}
            />
          </View>
          <Caption color="subtext">
            {t('finance.overview_month_burn_line', { pct: monthBudgetConsumedPct })}
          </Caption>
        </View>
      </DataCardSection>
      {hasData && recentRows.length > 0 ? (
        <View style={styles.recentList}>
          {recentRows.map((row) => {
            const title = row.tx.name?.trim() ? row.tx.name : row.categoryName;
            const toneClass =
              row.tx.kind === 'income' ? 'text-success' : row.tx.kind === 'expense' ? 'text-danger' : 'text-text';
            return (
              <DataCard
                key={`${row.tx.dayKey}-${row.tx.id}`}
                density="compact"
                title={title}
                onPress={() => router.push('/finance?tab=movements' as never)}
                accessibilityLabel={title}
                trailing={
                  <Body className={toneClass} style={{ fontWeight: '700' }}>
                    {formatFinanceTransactionAmount(row.tx.amount, row.tx.kind as never)}
                  </Body>
                }
              />
            );
          })}
        </View>
      ) : null}
      <View style={styles.summaryToggleRow}>
        <Button
          label={t('finance.view_all')}
          variant="primary"
          fullWidth
          onPress={onShowFull}
          accessibilityLabel={t('finance.view_all')}
        />
      </View>
    </>
  );
}

// Month-selection state for the dashboard (monthKey + prev/next month/year
// navigation). Kept in the screen because only the overview owns the
// month cursor; the dashboard read itself is `useFinanceDashboard`.
function useOverviewMonth() {
  const [selectedMonthDate, setSelectedMonthDate] = useState(new Date());

  const monthKey = useMemo(() => toMonthKey(selectedMonthDate), [selectedMonthDate]);

  const handlePrevMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
      return d;
    });
  }, []);

  const handleNextMonth = useCallback(() => {
    setSelectedMonthDate((prev) => {
      const d = new Date(prev);
      d.setDate(1);
      d.setMonth(d.getMonth() + 1);
      return d;
    });
  }, []);

  const handlePrevYear = useCallback(() => {
    setSelectedMonthDate((prev) => new Date(prev.getFullYear() - 1, prev.getMonth(), 1));
  }, []);

  const handleNextYear = useCallback(() => {
    setSelectedMonthDate((prev) => new Date(prev.getFullYear() + 1, prev.getMonth(), 1));
  }, []);

  return {
    monthKey,
    monthLabel: formatFinanceMonthLabel(monthKey, 'long'),
    handlePrevMonth,
    handleNextMonth,
    handlePrevYear,
    handleNextYear,
  };
}

const styles = StyleSheet.create({
  monthNavWrapper: {
    marginHorizontal: 12,
    marginBottom: 12,
  },
  sectionCard: {
    marginHorizontal: 12,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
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
    flex: 1,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionButton: {
    width: 32,
    height: 32,
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 3,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  metricValue: {
    fontSize: 15,
    marginTop: 1,
  },
  progressContainer: {
    gap: 6,
    marginTop: 2,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  bar: {
    height: '100%',
    borderRadius: 3,
  },
  progressFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  desktopWrap: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  desktopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  desktopMain: {
    flex: 62,
  },
  desktopRail: {
    flex: 38,
  },
  summaryCard: {
    marginHorizontal: 12,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  summaryMetrics: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  summaryValue: {
    fontSize: 20,
    marginTop: 1,
  },
  recentList: {
    marginHorizontal: 12,
    marginBottom: 4,
    gap: 8,
  },
  summaryToggleRow: {
    marginHorizontal: 12,
    marginBottom: 12,
    marginTop: 8,
  },
  alertList: {
    gap: 6,
    marginTop: 2,
  },
  listCaption: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  alertText: {
    fontSize: 13,
    flex: 1,
  },
  upcomingList: {
    gap: 6,
    marginTop: 2,
  },
  upcomingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  upcomingText: {
    fontSize: 13,
    flex: 1,
  },
  upcomingAmount: {
    fontSize: 13,
    fontWeight: '600',
  },
});