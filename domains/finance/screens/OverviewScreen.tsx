import { getLocale, t } from '@/i18n';
import { Body, Button, Caption, Micro, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAccounts, useFinanceDashboard, useTransactions } from '../hooks';
import { formatEUR } from '../utils';

const CATEGORY_ICONS: Record<string, string> = {
  income: '💼',
  expense: '🛒',
  transfer: '↔️',
  saving: '💙',
  loan_payment: '🏠',
  Alimentación: '🛒',
  Transporte: '⛽',
  Nómina: '💼',
  Gasolina: '⛽',
};

function formatMonthYear(date: Date, month: 'short' | 'long' = 'long') {
  return new Intl.DateTimeFormat(getLocale(), { month, year: 'numeric' }).format(date);
}

function MonthNavigator({
  monthKey,
  onPrev,
  onNext,
}: {
  monthKey: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  const { colors } = useTheme();
  const [year, month] = monthKey.split('-');
  const monthDate = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1);
  const label = formatMonthYear(monthDate, 'short');

  return (
    <View style={[styles.monthNav, { borderColor: colors.border }]}>
      <Pressable onPress={onPrev} style={styles.monthArrow}>
        <Body color="subtext" style={styles.monthArrowText}>‹</Body>
      </Pressable>
      <Caption style={styles.monthLabel}>{label}</Caption>
      <Pressable onPress={onNext} style={styles.monthArrow}>
        <Body color="subtext" style={styles.monthArrowText}>›</Body>
      </Pressable>
    </View>
  );
}

function StatCard({
  icon,
  label,
  value,
  valueColor,
}: {
  icon: string;
  label: string;
  value: string;
  valueColor?: string;
}) {
  const { colors } = useTheme();
  return (
    <ThemedCard style={styles.statCard}>
      <Text style={styles.statIcon}>{icon}</Text>
      <Micro color="subtext" style={styles.statLabel}>{label}</Micro>
      <Body style={[styles.statValue, { color: valueColor ?? colors.text }]}>{value}</Body>
    </ThemedCard>
  );
}

function TransactionRow({
  tx,
  categoryName,
}: {
  tx: any;
  categoryName: string;
}) {
  const { colors } = useTheme();
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const sign = isIncome ? '+' : isExpense ? '-' : '';
  const amountColor = isIncome ? colors.success : isExpense ? colors.danger : colors.text;
  const icon = CATEGORY_ICONS[categoryName] ?? CATEGORY_ICONS[tx.kind] ?? '💳';

  const relativeDay = (() => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (tx.dayKey === today) return t('common.day_today');
    if (tx.dayKey === yesterday) return t('finance.yesterday');

    const [y, m, d] = tx.dayKey.split('-').map((part) => parseInt(part, 10));
    const txDate = new Date(y, m - 1, d);
    return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' }).format(txDate);
  })();

  return (
    <View style={[styles.txRow, { borderTopColor: colors.border }]}>
      <View style={[styles.txIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.txIcon}>{icon}</Text>
      </View>
      <View style={styles.txInfo}>
        <Body style={styles.txName}>
          {tx.name ?? categoryName ?? t('finance.transaction_singular')}
        </Body>
        <Caption color="subtext" style={styles.txMeta}>
          {categoryName} · {relativeDay}
        </Caption>
      </View>
      <Body style={[styles.txAmount, { color: amountColor }]}>
        {sign}€{Math.abs(tx.amount).toFixed(2).replace('.', ',')}
      </Body>
    </View>
  );
}

export function OverviewScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const pad = (n: number) => String(n).padStart(2, '0');
  const monthKey = `${year}-${pad(month)}`;

  const { dashboard } = useFinanceDashboard(monthKey);
  const { transactions } = useTransactions({ monthKey });
  useAccounts();

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    (dashboard?.summary?.categories ?? []).forEach((c: any) => map.set(c.categoryId, c.name));
    return map;
  }, [dashboard]);

  const summary = dashboard?.summary;
  const netWorth = dashboard?.accounts?.netWorth ?? 0;
  const netMonthly = summary?.netBalance ?? 0;

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayExpenses = (transactions ?? [])
    .filter((tx: any) => tx.dayKey === todayKey && tx.kind === 'expense')
    .reduce((sum: number, tx: any) => sum + tx.amount, 0);

  const handlePrev = () => {
    if (month === 1) { setMonth(12); setYear((y) => y - 1); }
    else setMonth((m) => m - 1);
  };
  const handleNext = () => {
    if (month === 12) { setMonth(1); setYear((y) => y + 1); }
    else setMonth((m) => m + 1);
  };

  const recentTx = (transactions ?? []).slice(0, 5);

  // Dark balance card uses the app's text color as background (dark in both themes)
  const balanceBg = colors.text;
  const balanceFg = colors.background;
  const balanceSubBg = colors.subtext + '33'; // 20% opacity overlay

  return (
    <Screen scrollable safeAreaEdges={['left', 'right', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <TitleXL style={styles.pageTitle}>{t('finance.title')}</TitleXL>
          <Caption color="subtext" style={styles.pageSubtitle}>
            {formatMonthYear(new Date(year, month - 1, 1), 'long')}
          </Caption>
        </View>
        <MonthNavigator monthKey={monthKey} onPrev={handlePrev} onNext={handleNext} />
      </View>

      {/* Balance card — dark inverted surface using theme text color */}
      <ThemedCard style={styles.balanceCard} contentStyle={[styles.balanceCardContent, { backgroundColor: balanceBg }]}> 
        <Micro style={[styles.balanceLabel, { color: balanceFg + 'AA' }]}>{t('finance.total_balance').toUpperCase()}</Micro>
        <TitleXL style={[styles.balanceAmount, { color: balanceFg }]}> 
          €{netWorth.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </TitleXL>
        <View style={styles.balanceRow}>
          <View style={[styles.balanceSub, { backgroundColor: balanceSubBg }]}>
            <Caption style={[styles.balanceSubLabel, { color: balanceFg + 'AA' }]}>{t('finance.monthly_net')}</Caption>
            <Body style={[styles.balanceSubValue, { color: netMonthly >= 0 ? colors.successSoft : colors.dangerSoft }]}> 
              {netMonthly >= 0 ? '+' : ''}€{Math.abs(netMonthly).toFixed(2).replace('.', ',')}
            </Body>
          </View>
          <View style={[styles.balanceSub, { backgroundColor: balanceSubBg, marginLeft: 12 }]}>
            <Caption style={[styles.balanceSubLabel, { color: balanceFg + 'AA' }]}>{t('finance.today_expenses')}</Caption>
            <Body style={[styles.balanceSubValue, { color: colors.dangerSoft }]}> 
              -{todayExpenses > 0
                ? `€${todayExpenses.toFixed(2).replace('.', ',')}`
                : '€0,00'}
            </Body>
          </View>
        </View>
      </ThemedCard>

      {/* Stat grid */}
      <View style={styles.statGrid}>
        <StatCard icon="💚" label={t('finance.income').toUpperCase()} value={formatEUR(summary?.income ?? 0)} />
        <StatCard icon="🔴" label={t('finance.expense').toUpperCase()} value={formatEUR(summary?.expense ?? 0)} valueColor={colors.danger} />
        <StatCard icon="💙" label={t('finance.savings').toUpperCase()} value={formatEUR(summary?.savings ?? 0)} />
        <StatCard icon="🟡" label={t('finance.loans').toUpperCase()} value={formatEUR(summary?.loanPayments ?? 0)} />
      </View>

      {/* Recent transactions */}
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recent').toUpperCase()}</Micro>
        <Button label={t('finance.view_all')} variant="secondary" fullWidth={false} onPress={() => router.navigate('/finance/movimientos')} />
      </View>

      <ThemedCard style={styles.txList}>
        {recentTx.length === 0 ? (
          <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_transactions')}</Caption>
        ) : null}
        {recentTx.map((tx: any) => (
          <TransactionRow
            key={tx.id}
            tx={tx}
            categoryName={categoryMap.get(tx.categoryId) ?? tx.kind}
          />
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
  pageTitle: {},
  pageSubtitle: {
    marginTop: 2,
  },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  monthArrow: { padding: 2 },
  monthArrowText: { fontWeight: '700' },
  monthLabel: { fontWeight: '700' },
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
  statIcon: { fontSize: 24, marginBottom: 8 },
  statLabel: {
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  statValue: {
    fontWeight: '700',
    letterSpacing: -0.3,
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
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  txIconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  txIcon: { fontSize: 20 },
  txInfo: { flex: 1 },
  txName: { fontWeight: '700', marginBottom: 2 },
  txMeta: {},
  txAmount: { fontWeight: '700' },
  emptyText: {
    padding: 24,
  },
});
