import { useHomeData } from './hooks/useHomeData';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Body, Button, DataCard, DataCardSection, StatCard, StatIcon } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { t } from '@/i18n';
import '../../global.css';

type ActivityCardModel = {
  id: 'exercise' | 'health';
  title: string;
  subtitle: string;
  href: '/workouts' | '/health';
  metrics: readonly { label: string; value: string }[];
};

type StatCardKey =
  | 'checking'
  | 'available'
  | 'savings'
  | 'investments'
  | 'income'
  | 'expense'
  | 'credit'
  | 'fijos';

function HomeScreenContent() {
  const router = useRouter();
  const { colors } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  // DA2 (FULL_UI_AUDIT_FINDINGS.md §6.1): desktop renders the full dashboard
  // in columns; narrow viewports render the mobile summary with drill-in.
  // Large-font accessibility mode keeps the full stacked content (nothing is
  // ever hidden there) on either width.
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;
  let statCardWidth: '23%' | '48%' | '100%' = '48%';
  if (singleColumn) statCardWidth = '100%';
  if (isDesktop) statCardWidth = '23%';
  const statCardStyle = [styles.statCard, { width: statCardWidth }];

  // activityCards + healthSignal are already scope-masked by useHomeData
  // (return '—' when the user scope is stale).
  const { finance, hasFinanceData, formatAmount, activityCards, healthSignal } = useHomeData();

  const loanAlertCount = finance.unreadLoanNotifications.length;

  const placeholder = '—';
  const amount = (value: number) => (hasFinanceData ? formatAmount(value) : placeholder);

  const [helpStat, setHelpStat] = useState<StatCardKey | null>(null);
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
      } as Record<StatCardKey, { title: string; body: string }>)[helpStat]
    : null;

  const accounts = finance.accounts;
  const summary = finance.summary;
  const netWorth = finance.netWorth;
  const totalDangerColor = colors.danger;
  const totalLabelColor = colors.text;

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

  if (isSummary) {
    return (
      <Screen scrollable safeAreaEdges={['left', 'right']}>
        <MonthSummarySection
          setHelpStat={setHelpStat}
          amount={amount}
          hasFinanceData={hasFinanceData}
          summary={summary}
          expenseDangerColor={colors.danger}
          router={router}
        />
        <NetWorthSummaryLine
          amount={amount}
          hasFinanceData={hasFinanceData}
          netWorth={netWorth}
          totalLabelColor={totalLabelColor}
          totalDangerColor={totalDangerColor}
          router={router}
        />
        <HealthSignalLine signal={healthSignal} router={router} />
        {hasFinanceData && loanAlertCount > 0 ? <LoanNotificationsLine count={loanAlertCount} router={router} /> : null}
        <ActivitySummarySection activityCards={activityCards as readonly ActivityCardModel[]} />
        <QuickActionsSingleSection router={router} />
        {helpSheet}
      </Screen>
    );
  }

  const fullContent = (
    <>
      <TotalSection
        statCardStyle={statCardStyle}
        setHelpStat={setHelpStat}
        amount={amount}
        hasFinanceData={hasFinanceData}
        accounts={accounts}
        netWorth={netWorth}
        totalLabelColor={totalLabelColor}
        totalDangerColor={totalDangerColor}
      />
      <MonthSection
        statCardStyle={statCardStyle}
        setHelpStat={setHelpStat}
        amount={amount}
        hasFinanceData={hasFinanceData}
        summary={summary}
        netMonthly={finance.netMonthly}
        expenseDangerColor={colors.danger}
        creditPrimaryColor={colors.primary}
      />
      <HealthSignalLine signal={healthSignal} router={router} />
      {hasFinanceData && loanAlertCount > 0 ? <LoanNotificationsLine count={loanAlertCount} router={router} /> : null}
      {isDesktop ? (
        <View style={styles.desktopRow}>
          <View style={styles.desktopCol}>
            <ActivitySection
              activityCards={activityCards as readonly ActivityCardModel[]}
              singleColumn
            />
          </View>
          <View style={styles.desktopCol}>
            <QuickActionsSection router={router} singleColumn />
          </View>
        </View>
      ) : (
        <>
          <ActivitySection
            activityCards={activityCards as readonly ActivityCardModel[]}
            singleColumn={singleColumn}
          />
          <QuickActionsSection router={router} singleColumn={singleColumn} />
        </>
      )}
    </>
  );

  return (
    <Screen scrollable safeAreaEdges={['left', 'right']}>
      {isDesktop ? <View style={styles.desktopWrap}>{fullContent}</View> : fullContent}
      {helpSheet}
    </Screen>
  );
}

type TotalSectionAccounts = {
  checkingBalance: number;
  checkingMinusCreditBalance: number;
  savingsBalance: number;
  investmentBalance: number;
} | undefined;

type TotalSectionProps = {
  statCardStyle: ViewStyle[];
  setHelpStat: (key: StatCardKey) => void;
  amount: (n: number) => string;
  hasFinanceData: boolean;
  accounts: TotalSectionAccounts;
  netWorth: number;
  totalLabelColor: string;
  totalDangerColor: string;
};

function TotalSection({
  statCardStyle,
  setHelpStat,
  amount,
  hasFinanceData,
  accounts,
  netWorth,
  totalLabelColor,
  totalDangerColor,
}: TotalSectionProps) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.totalCard} density="compact">
      <View style={styles.totalHeader}>
        <Body style={[styles.totalLabel, { color: colors.subtext }]}>{t('home.stats.title').toUpperCase()}</Body>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.totalAmount, { color: netWorth < 0 ? totalDangerColor : totalLabelColor }]}
        >
          {hasFinanceData ? amount(netWorth) : '—'}
        </Text>
      </View>
      <View style={styles.balanceGrid}>
        <StatCard
          density="compact"
          leading={<StatIcon emoji="🏦" />}
          label={t('finance.balance_checking').toUpperCase()}
          value={amount(accounts?.checkingBalance ?? 0)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('checking'), accessibilityLabel: t('common.more_info_about', { name: t('finance.balance_checking') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="💵" />}
          label={t('finance.balance_checking_net').toUpperCase()}
          value={amount(accounts?.checkingMinusCreditBalance ?? 0)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('available'), accessibilityLabel: t('common.more_info_about', { name: t('finance.balance_checking_net') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="🐷" />}
          label={t('finance.balance_savings').toUpperCase()}
          value={amount(accounts?.savingsBalance ?? 0)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('savings'), accessibilityLabel: t('common.more_info_about', { name: t('finance.balance_savings') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📈" />}
          label={t('finance.balance_investments').toUpperCase()}
          value={amount(accounts?.investmentBalance ?? 0)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('investments'), accessibilityLabel: t('common.more_info_about', { name: t('finance.balance_investments') }) }}
        />
      </View>
    </DataCardSection>
  );
}

type MonthSectionSummary = {
  effectiveIncome: number;
  effectiveExpense: number;
  creditExpense: number;
  effectiveFijos: number;
} | undefined;

type MonthSectionProps = {
  statCardStyle: ViewStyle[];
  setHelpStat: (key: StatCardKey) => void;
  amount: (n: number) => string;
  hasFinanceData: boolean;
  summary: MonthSectionSummary;
  netMonthly: number;
  expenseDangerColor: string;
  creditPrimaryColor: string;
};

function MonthSection({
  statCardStyle,
  setHelpStat,
  amount,
  hasFinanceData,
  summary,
  netMonthly,
  expenseDangerColor,
  creditPrimaryColor,
}: MonthSectionProps) {
  const { colors } = useTheme();
  const placeholder = hasFinanceData ? '' : '—';
  return (
    <DataCardSection style={styles.monthCard} density="compact">
      <View style={styles.totalHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('finance.month').toUpperCase()}</Body>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.totalAmount, { color: netMonthly < 0 ? colors.danger : colors.text }]}
        >
          {hasFinanceData ? amount(netMonthly) : placeholder}
        </Text>
      </View>
      <View style={styles.statGrid}>
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📥" />}
          label={t('finance.income').toUpperCase()}
          value={hasFinanceData ? amount(summary?.effectiveIncome ?? 0) : placeholder}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('income'), accessibilityLabel: t('common.more_info_about', { name: t('finance.income') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📤" />}
          label={t('finance.expense').toUpperCase()}
          value={hasFinanceData ? amount(summary?.effectiveExpense ?? 0) : placeholder}
          valueColor={expenseDangerColor}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('expense'), accessibilityLabel: t('common.more_info_about', { name: t('finance.expense') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="💳" />}
          label={t('finance.credit_expense').toUpperCase()}
          value={hasFinanceData ? amount(summary?.creditExpense ?? 0) : placeholder}
          valueColor={creditPrimaryColor}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('credit'), accessibilityLabel: t('common.more_info_about', { name: t('finance.credit_expense') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="🔥" />}
          label={t('finance.fixed_costs').toUpperCase()}
          value={hasFinanceData ? amount(summary?.effectiveFijos ?? 0) : placeholder}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('fijos'), accessibilityLabel: t('common.more_info_about', { name: t('finance.fixed_costs') }) }}
        />
      </View>
    </DataCardSection>
  );
}

type ActivitySectionProps = {
  activityCards: readonly ActivityCardModel[];
  singleColumn: boolean;
};

function ActivitySection({ activityCards, singleColumn }: ActivitySectionProps) {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <View style={styles.sectionHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('home.activity.title').toUpperCase()}</Body>
      </View>
      <View style={styles.activityGrid}>
        {activityCards.map((card) => (
          <View key={card.id} style={[styles.activityTile, singleColumn ? styles.tileSingle : styles.tilePair]}>
            <DataCard
              title={card.title}
              subtitle={card.subtitle}
              meta={card.metrics.map((metric) => ({ label: metric.label, value: metric.value }))}
              onPress={() => router.push(card.href as any)}
              accessibilityLabel={card.title}
              density="compact"
            />
          </View>
        ))}
      </View>
    </DataCardSection>
  );
}

type QuickActionsSectionProps = {
  router: ReturnType<typeof useRouter>;
  singleColumn: boolean;
};

function QuickActionsSection({ router, singleColumn }: QuickActionsSectionProps) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <View style={styles.sectionHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('home.quick_actions.title').toUpperCase()}</Body>
      </View>
      <View style={styles.quickActionsGrid}>
        <View style={[styles.activityTile, singleColumn ? styles.tileSingle : styles.tilePair]}>
          <DataCard
            title={t('home.quick_actions.add_transaction')}
            subtitle={t('home.quick_actions.add_transaction_help')}
            onPress={() => router.push('/finance')}
            accessibilityLabel={t('home.quick_actions.add_transaction')}
            density="compact"
          />
        </View>
        <View style={[styles.activityTile, singleColumn ? styles.tileSingle : styles.tilePair]}>
          <DataCard
            title={t('home.quick_actions.open_finance')}
            subtitle={t('home.quick_actions.open_finance_help')}
            onPress={() => router.push('/finance')}
            accessibilityLabel={t('home.quick_actions.open_finance')}
            density="compact"
          />
        </View>
      </View>
    </DataCardSection>
  );
}

export function HomeScreen() {
  return (
    <ProtectedRoute>
      <HomeScreenContent />
    </ProtectedRoute>
  );
}

// ─── DA2 mobile summary (UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md §6.1) ───
// Narrow viewports show only the populated, useful numbers in this order:
// ① MES (Ingresos + Gastos) + open-finance CTA; ② NET WORTH as a single line
// (tap → /finance); ③ ACTIVITY as 2 side-by-side tiles with 1 metric each;
// ④ QUICK ACTIONS as the single add-transaction tile. The `?` help affordances
// survive on the visible cards; everything else lives one tap away in /finance.

type MonthSummarySectionProps = {
  setHelpStat: (key: StatCardKey) => void;
  amount: (n: number) => string;
  hasFinanceData: boolean;
  summary: MonthSectionSummary;
  expenseDangerColor: string;
  router: ReturnType<typeof useRouter>;
};

function MonthSummarySection({
  setHelpStat,
  amount,
  hasFinanceData,
  summary,
  expenseDangerColor,
  router,
}: MonthSummarySectionProps) {
  const transactionsRoute = '/finance/transactions';
  const { colors } = useTheme();
  const fullWidth = [styles.statCard, styles.statCardFull];
  return (
    <DataCardSection style={styles.monthCard} density="compact">
      <View style={styles.sectionHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('finance.month').toUpperCase()}</Body>
      </View>
      <View style={styles.summaryGrid}>
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📥" />}
          label={t('finance.income').toUpperCase()}
          value={hasFinanceData ? amount(summary?.effectiveIncome ?? 0) : '—'}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={fullWidth}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('income'), accessibilityLabel: t('common.more_info_about', { name: t('finance.income') }) }}
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📤" />}
          label={t('finance.expense').toUpperCase()}
          value={hasFinanceData ? amount(summary?.effectiveExpense ?? 0) : '—'}
          valueColor={expenseDangerColor}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={fullWidth}
          contentAlign="center"
          infoAction={{ onPress: () => setHelpStat('expense'), accessibilityLabel: t('common.more_info_about', { name: t('finance.expense') }) }}
        />
      </View>
      <View style={styles.summaryCta}>
        <Button
          label={t('home.quick_actions.open_finance')}
          variant="primary"
          fullWidth
          onPress={() => router.push(transactionsRoute as any)}
          accessibilityLabel={t('home.quick_actions.open_finance')}
        />
      </View>
    </DataCardSection>
  );
}

type NetWorthSummaryLineProps = {
  amount: (n: number) => string;
  hasFinanceData: boolean;
  netWorth: number;
  totalLabelColor: string;
  totalDangerColor: string;
  router: ReturnType<typeof useRouter>;
};

function NetWorthSummaryLine({
  amount,
  hasFinanceData,
  netWorth,
  totalLabelColor,
  totalDangerColor,
  router,
}: NetWorthSummaryLineProps) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.monthCard} density="compact">
      <TouchableOpacity
        onPress={() => router.push('/finance')}
        accessibilityRole="button"
        accessibilityLabel={t('home.quick_actions.open_finance')}
        style={styles.netWorthLine}
      >
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>
          {t('home.stats.title').toUpperCase()}
        </Body>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.totalAmount, { color: netWorth < 0 ? totalDangerColor : totalLabelColor }]}
        >
          {hasFinanceData ? amount(netWorth) : '—'}
        </Text>
      </TouchableOpacity>
    </DataCardSection>
  );
}

function HealthSignalLine({ signal, router }: { signal: string; router: ReturnType<typeof useRouter> }) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <TouchableOpacity
        onPress={() => router.push('/health')}
        accessibilityRole="button"
        accessibilityLabel={t('home.health.title')}
        style={styles.netWorthLine}
      >
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>
          {t('home.health.title').toUpperCase()}
        </Body>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.totalAmount, { color: colors.text }]}
        >
          {signal}
        </Text>
      </TouchableOpacity>
    </DataCardSection>
  );
}

function LoanNotificationsLine({ count, router }: { count: number; router: ReturnType<typeof useRouter> }) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <TouchableOpacity
        onPress={() => router.push('/finance/loans')}
        accessibilityRole="button"
        accessibilityLabel={t('home.loan_notifications.title')}
        style={styles.netWorthLine}
      >
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>
          {t('home.loan_notifications.title').toUpperCase()}
        </Body>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.totalAmount, { color: colors.danger }]}
        >
          {t('home.loan_notifications.pending', { count })}
        </Text>
      </TouchableOpacity>
    </DataCardSection>
  );
}

function ActivitySummarySection({ activityCards }: { activityCards: readonly ActivityCardModel[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <View style={styles.sectionHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('home.activity.title').toUpperCase()}</Body>
      </View>
      <View style={styles.activityGrid}>
        {activityCards.map((card) => (
          <View key={card.id} style={[styles.activityTile, styles.tilePair]}>
            <DataCard
              title={card.title}
              subtitle={card.subtitle}
              meta={card.metrics.slice(0, 1).map((metric) => ({ label: metric.label, value: metric.value }))}
              onPress={() => router.push(card.href as any)}
              accessibilityLabel={card.title}
              density="compact"
            />
          </View>
        ))}
      </View>
    </DataCardSection>
  );
}

function QuickActionsSingleSection({ router }: { router: ReturnType<typeof useRouter> }) {
  const { colors } = useTheme();
  return (
    <DataCardSection style={styles.activitySection} density="compact">
      <View style={styles.sectionHeader}>
        <Body style={[styles.sectionLabel, { color: colors.subtext }]}>{t('home.quick_actions.title').toUpperCase()}</Body>
      </View>
      <View style={styles.quickActionsGrid}>
        <View style={[styles.activityTile, styles.tileSingle]}>
          <DataCard
            title={t('home.quick_actions.add_transaction')}
            subtitle={t('home.quick_actions.add_transaction_help')}
            onPress={() => router.push('/finance')}
            accessibilityLabel={t('home.quick_actions.add_transaction')}
            density="compact"
          />
        </View>
      </View>
    </DataCardSection>
  );
}

const styles = StyleSheet.create({
  totalCard: { marginHorizontal: 12, marginBottom: 12, borderRadius: 16 },
  totalHeader: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', rowGap: 4, columnGap: 8, paddingHorizontal: 8, paddingTop: 0, paddingBottom: 6 },
  totalLabel: { letterSpacing: 1 },
  totalAmount: { fontSize: 20, fontWeight: '700', letterSpacing: -0.5, flexShrink: 1 },
  balanceGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingBottom: 4, gap: 6 },
  monthCard: { marginHorizontal: 12, marginBottom: 12, borderRadius: 16 },
  sectionHeader: { paddingHorizontal: 8, paddingTop: 0, paddingBottom: 6 },
  sectionLabel: { letterSpacing: 1 },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingBottom: 4, gap: 6 },
  statCard: { width: '48%', flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  activitySection: { marginHorizontal: 12, marginBottom: 12, borderRadius: 16 },
  activityGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingBottom: 4, gap: 8 },
  quickActionsGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingBottom: 4, gap: 8 },
  activityTile: { flexGrow: 1 },
  tilePair: { width: '48%' },
  tileSingle: { width: '100%' },
  desktopWrap: { width: '100%', maxWidth: 960, alignSelf: 'center' },
  desktopRow: { flexDirection: 'row', gap: 16 },
  desktopCol: { flex: 1 },
  statCardFull: { width: '100%' },
  summaryGrid: { paddingHorizontal: 4, paddingBottom: 4, gap: 6 },
  summaryCta: { paddingHorizontal: 4, paddingBottom: 4, paddingTop: 6 },
  netWorthLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', rowGap: 4, columnGap: 8, paddingHorizontal: 8, paddingVertical: 4 },
});
