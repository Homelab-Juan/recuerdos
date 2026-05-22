import { Share2 } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, IconButton, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';

import { AccountFormModal, CategoryFormModal, ShareAccountModal } from '../components/forms';
import { useAccountForm, useCategoryForm, useFinanceAccountsData } from '../hooks';
import { formatFinanceAmount } from '../utils';

type FinanceAccountsData = ReturnType<typeof useFinanceAccountsData>;
type DashboardAccountRow = FinanceAccountsData['accounts'][number];
type DashboardCategoryRow = FinanceAccountsData['rootCategories'][number];

const ACCOUNT_TYPE_ICONS: Record<string, string> = {
  bank: '🏦',
  cash: '💵',
  virtual: '💰',
  saving: '💎',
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

function AccountRow({ account, onPress, onShare }: { account: DashboardAccountRow; onPress?: () => void; onShare: () => void }) {
  const { colors } = useTheme();
  const icon = ACCOUNT_TYPE_ICONS[account.type ?? 'bank'] ?? '🏦';
  const typeLabel = getAccountTypeLabel(account.type ?? 'bank');

  const content = (
    <>
      <View style={[styles.accountIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.accountIcon}>{icon}</Text>
      </View>
      <View style={styles.accountInfo}>
        <Body style={styles.accountName}>{account.name}</Body>
        <Caption color="subtext" style={styles.accountType}>{typeLabel}</Caption>
      </View>
    </>
  );

  return (
    <ThemedCard style={styles.accountRow}>
      {onPress ? (
        <Pressable onPress={onPress} style={styles.accountRowPressable}>
          {content}
        </Pressable>
      ) : (
        <View style={styles.accountRowPressable}>
          {content}
        </View>
      )}
      <View style={styles.accountActions}>
        <Body style={styles.accountBalance}>{formatFinanceAmount(account.balance)}</Body>
        <IconButton
          icon={<Share2 size={18} />}
          tone="primary"
          onPress={onShare}
          accessibilityLabel={t('finance.share_account')}
        />
      </View>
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

type CuentasScreenProps = {
  setupMode?: boolean;
};

export function CuentasScreen({ setupMode = false }: CuentasScreenProps) {
  const { isLoading, accounts, categories, rootCategories } = useFinanceAccountsData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<DashboardAccountRow | null>(null);
  const accountForm = useAccountForm();
  const categoryForm = useCategoryForm();

  const openAccountModal = useCallback(() => {
    accountForm.resetForm();
    setShowAccountModal(true);
  }, [accountForm]);

  const openCategoryModal = useCallback(() => {
    categoryForm.resetForm();
    setShowCategoryModal(true);
  }, [categoryForm]);

  const openShareModal = useCallback((account: DashboardAccountRow) => {
    setShareTarget(account);
  }, []);

  const closeShareModal = useCallback(() => {
    setShareTarget(null);
  }, []);

  const openEditAccountModal = useCallback((account: DashboardAccountRow) => {
    accountForm.loadForEditing({
      accountId: account.accountId,
      name: account.name,
      type: account.type,
      currency: account.currency,
      initialBalance: account.initialBalance,
      userId: (account as any).userId,
    });
    setShowAccountModal(true);
  }, [accountForm]);

  const incomeCategories = useMemo(
    () => rootCategories.filter((cat) => cat.type === 'income'),
    [rootCategories],
  );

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
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={styles.topBlock}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.accounts').toUpperCase()}</Micro>
          <Body style={styles.subtitle}>{setupMode ? t('finance.setup_subtitle') : t('finance.accounts_subtitle')}</Body>
        </View>

        <View style={styles.sectionHeader}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_account')}`} variant="secondary" fullWidth={false} onPress={openAccountModal} />
        </View>

        {accounts.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_accounts')} actionLabel={t('finance.add_account')} onAction={openAccountModal} />
          </View>
        )}

        {accounts.map((account: DashboardAccountRow) => {
          const isOwned = currentUserId === (account as any).userId;
          return (
            <AccountRow key={account.accountId} account={account} onPress={isOwned ? () => openEditAccountModal(account) : undefined} onShare={() => openShareModal(account)} />
          );
        })}

        <View style={[styles.sectionHeader, { marginTop: 24 }]}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_category')}`} variant="secondary" fullWidth={false} onPress={openCategoryModal} />
        </View>

        {rootCategories.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_categories')} actionLabel={t('finance.add_category')} onAction={openCategoryModal} />
          </View>
        )}

        <View style={styles.categoryGrid}>
          {rootCategories.map((cat: DashboardCategoryRow) => (
            <CategoryChip key={cat.id} category={cat} />
          ))}
        </View>

        <View style={{ height: 24 }} />
      </Screen>

      <AccountFormModal visible={showAccountModal} onClose={() => setShowAccountModal(false)} form={accountForm} incomeCategories={incomeCategories} />
      <CategoryFormModal
        visible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        form={categoryForm}
        parentOptions={rootCategories.map((category) => ({ id: category.id, name: category.name }))}
      />
      <ShareAccountModal
        visible={shareTarget !== null}
        onClose={closeShareModal}
        account={shareTarget ? { id: shareTarget.accountId, name: shareTarget.name } : null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  topBlock: {
    paddingHorizontal: 20,
    marginBottom: 16,
    gap: 4,
  },
  subtitle: {
    maxWidth: 340,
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
  accountRowPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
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
  accountActions: {
    alignItems: 'flex-end',
    gap: 10,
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
