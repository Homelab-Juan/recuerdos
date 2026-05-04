import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { StyleSheet, Text, View } from 'react-native';
import { useFinanceAccountsData } from '../hooks';
import { formatFinanceAmount } from '../utils';

type FinanceAccountsData = ReturnType<typeof useFinanceAccountsData>;
type DashboardAccountRow = FinanceAccountsData['accounts'][number];
type DashboardPlanRow = FinanceAccountsData['loanPlans'][number] & {
  kind?: string;
  amount: number;
  name?: string;
};
type DashboardCategoryRow = FinanceAccountsData['rootCategories'][number];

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

function AccountRow({ account }: { account: DashboardAccountRow }) {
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
      <Body style={styles.accountBalance}>{formatFinanceAmount(account.balance)}</Body>
    </ThemedCard>
  );
}

function CategoryChip({ category }: { category: DashboardCategoryRow }) {
  return (
    <ThemedCard style={styles.categoryChip}>
      <Caption color="subtext" style={styles.categoryType}>
        {getCategoryTypeLabel(category.type)}
      </Caption>
      <Body style={styles.categoryName}>{category.name}</Body>
    </ThemedCard>
  );
}

function LoanRow({ plan }: { plan: DashboardPlanRow }) {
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
        {formatFinanceAmount(plan.amount ?? 0)}/mes
      </Body>
    </ThemedCard>
  );
}

export function CuentasScreen() {
  const { isLoading, accounts, loanPlans, rootCategories } = useFinanceAccountsData();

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
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {accounts.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_accounts')}
            actionLabel={t('finance.add_account')}
          />
        </View>
      )}

      {accounts.map((account: DashboardAccountRow) => (
        <AccountRow key={account.accountId} account={account} />
      ))}

      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={`+ ${t('finance.new_singular')}`} variant="secondary" fullWidth={false} />
      </View>

      {rootCategories.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_categories')}
          />
        </View>
      )}

      <View style={styles.categoryGrid}>
        {rootCategories.map((cat: DashboardCategoryRow) => (
          <CategoryChip key={cat.id} category={cat} />
        ))}
      </View>

      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.loans').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {loanPlans.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_loans')}
            actionLabel={t('finance.add_loan')}
          />
        </View>
      )}

      {loanPlans.map((plan: DashboardPlanRow) => (
        <LoanRow key={plan.id} plan={plan} />
      ))}

      <View style={{ height: 24 }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  loadingCard: {
    marginHorizontal: 16,
    marginTop: 16,
    minHeight: 150,
  },
  loadingContent: {
    alignItems: 'center',
    gap: 12,
    padding: 24,
  },
});
