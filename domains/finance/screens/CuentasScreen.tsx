import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { Body, Button, Caption, Micro, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFinanceDashboard, useFinanceScope } from '../hooks';

const ACCOUNT_TYPE_ICONS: Record<string, string> = {
  bank: '🏦',
  cash: '💵',
  virtual: '💰',
  saving: '💰',
};

function getAccountTypeLabel(type: string) {
  switch (type) {
    case 'bank':
      return t('finance.account_type_bank');
    case 'cash':
      return t('finance.account_type_cash');
    case 'virtual':
      return t('finance.account_type_virtual');
    case 'saving':
      return t('finance.account_type_saving');
    default:
      return type;
  }
}

function getCategoryTypeLabel(type: string) {
  switch (type) {
    case 'income':
      return t('finance.kind_income');
    case 'expense':
      return t('finance.kind_expense');
    case 'saving':
      return t('finance.kind_saving');
    case 'loan':
      return t('finance.loan_singular');
    default:
      return type;
  }
}

function AccountRow({ account }: { account: any }) {
  const { colors } = useTheme();
  const icon = ACCOUNT_TYPE_ICONS[account.type ?? 'bank'] ?? '🏦';
  const typeLabel = getAccountTypeLabel(account.type ?? 'bank');

  return (
    <ThemedCard style={styles.accountRow}>
      <View style={[styles.accountIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.accountIcon}>{icon}</Text>
      </View>
      <View style={styles.accountInfo}>
        <Body style={styles.accountName}>{account.name}</Body>
        <Caption color="subtext" style={styles.accountType}>{typeLabel}</Caption>
      </View>
      <Body style={styles.accountBalance}>
        €{account.balance.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </Body>
    </ThemedCard>
  );
}

function CategoryChip({ category }: { category: any }) {
  return (
    <ThemedCard style={styles.categoryChip}>
      <Caption color="subtext" style={styles.categoryType}>
        {getCategoryTypeLabel(category.type)}
      </Caption>
      <Body style={styles.categoryName}>{category.name}</Body>
    </ThemedCard>
  );
}

function LoanRow({ plan }: { plan: any }) {
  const { colors } = useTheme();
  return (
    <ThemedCard style={styles.accountRow}>
      <View style={[styles.accountIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.accountIcon}>📋</Text>
      </View>
      <View style={styles.accountInfo}>
        <Body style={styles.accountName}>{plan.name ?? t('finance.loan_singular')}</Body>
        <Caption color="subtext" style={styles.accountType}>{t('finance.active_monthly')}</Caption>
      </View>
      <Body style={styles.accountBalance}>
        €{(plan.amount ?? 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mes
      </Body>
    </ThemedCard>
  );
}

export function CuentasScreen() {
  const { dashboard, plans } = useFinanceDashboard();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const categories = useCachedQuery(api.finance.listCategories, scopeQueryParams);

  const accounts = dashboard?.accounts?.accounts ?? [];

  const loanPlans = useMemo(
    () => (plans ?? []).filter((p: any) => p.kind === 'loan'),
    [plans],
  );

  const rootCategories = useMemo(
    () => (categories ?? []).filter((c: any) => !c.parentId && c.isLeaf),
    [categories],
  );

  return (
    <Screen scrollable safeAreaEdges={['left', 'right', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TitleXL style={styles.pageTitle}>{t('finance.accounts')}</TitleXL>
        <Caption color="subtext" style={styles.pageSubtitle}>
          {t('finance.accounts_subtitle')}
        </Caption>
      </View>

      {/* My accounts */}
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {accounts.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_accounts')}</Caption>
      )}

      {accounts.map((account: any) => (
        <AccountRow key={account.accountId} account={account} />
      ))}

      {/* Categories */}
      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={`+ ${t('finance.new_singular')}`} variant="secondary" fullWidth={false} />
      </View>

      {rootCategories.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_categories')}</Caption>
      )}

      <View style={styles.categoryGrid}>
        {rootCategories.map((cat: any) => (
          <CategoryChip key={cat.id} category={cat} />
        ))}
      </View>

      {/* Loans */}
      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.loans').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {loanPlans.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_loans')}</Caption>
      )}

      {loanPlans.map((plan: any) => (
        <LoanRow key={plan.id} plan={plan} />
      ))}

      <View style={{ height: 24 }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  pageTitle: {},
  pageSubtitle: {
    marginTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 10,
  },
  accountIconWrapper: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  accountIcon: { fontSize: 24 },
  accountInfo: { flex: 1 },
  accountName: {
    marginBottom: 3,
  },
  accountType: {},
  accountBalance: {
    fontWeight: '700',
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 10,
  },
  categoryChip: {
    width: '46%',
    flexGrow: 1,
  },
  categoryType: {
    marginBottom: 4,
  },
  categoryName: {
    fontWeight: '700',
  },
  emptyText: {
    padding: 20,
  },
});
