import { GripVertical, Share2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { SortableList } from '@/ui/components/SortableList';
import { useResponsiveLayout } from '@/hooks';
import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { Body, Button, EmptyState, Micro } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
import { useTheme } from '@/ui/theme';

import { AccountFormModal, ShareAccountModal } from '../forms';
import { useAccountForm, useFinanceAccountsData } from '../../hooks';
import { formatFinanceAmount } from '../../utils';
import { SharedBadge } from './SharedBadge';

type FinanceAccountsData = ReturnType<typeof useFinanceAccountsData>;
type DashboardAccountRow = FinanceAccountsData['accounts'][number];

const ACCOUNT_ROW_ESTIMATE = 110;

function getAccountTypeLabel(type: string) {
  switch (type) {
    case 'checking':
      return t('finance.account_type_checking');
    case 'savings':
      return t('finance.account_type_savings');
    case 'investment':
      return t('finance.account_type_investment');
    case 'credit':
      return t('finance.account_type_credit');
    default:
      return type;
  }
}

function AccountRow({
  account,
  allAccounts,
  isDragging,
  isShared,
  onPress,
  onShare,
}: {
  account: DashboardAccountRow;
  allAccounts: DashboardAccountRow[];
  isDragging: boolean;
  isShared: boolean;
  onPress?: () => void;
  onShare: () => void;
}) {
  const { colors } = useTheme();
  const typeLabel = getAccountTypeLabel(account.type ?? 'checking');
  const isCredit = account.type === 'credit';
  const creditLimit = (account as any).creditLimit;
  const spent = isCredit && account.balance !== undefined ? Math.abs(account.balance) : 0;
  const availableCredit = isCredit && creditLimit !== undefined
    ? Math.max(0, creditLimit - spent)
    : null;

  const childCreditAccounts = allAccounts.filter(
    (a) => (a as any).parentAccountId === account.accountId && a.type === 'credit',
  );
  const totalCreditDebt = childCreditAccounts.reduce(
    (sum, a) => sum + Math.abs(a.balance ?? 0),
    0,
  );
  const remainingAfterCredit = totalCreditDebt > 0
    ? account.balance - totalCreditDebt
    : null;

  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const meta: { label: string; value: string; valueColor?: 'text' | 'subtext' | 'primary' | 'danger' | 'success' }[] = [
    { label: t('finance.account_type').toUpperCase(), value: typeLabel },
  ];
  if (isCredit && creditLimit !== undefined) {
    meta.push({ label: t('finance.credit_limit').toUpperCase(), value: formatFinanceAmount(creditLimit) });
    meta.push({ label: t('finance.spent').toUpperCase(), value: formatFinanceAmount(spent), valueColor: 'danger' });
    if (availableCredit !== null) {
      meta.push({ label: t('finance.available_credit').toUpperCase(), value: formatFinanceAmount(availableCredit), valueColor: 'primary' });
    }
  } else if (!isCredit && remainingAfterCredit !== null) {
    meta.push({
      label: t('finance.available_after_credit').toUpperCase(),
      value: formatFinanceAmount(remainingAfterCredit),
      valueColor: remainingAfterCredit >= 0 ? 'subtext' : 'danger',
    });
  }

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        title={account.name}
        shared={isShared}
        meta={meta}
        amount={{ label: t('finance.current_balance'), value: formatFinanceAmount(account.balance) }}
        onPress={onPress}
        leading={<GripVertical size={18} color={colors.subtext} />}
        actions={[
          {
            icon: <Share2 size={16} />,
            tone: 'neutral',
            onPress: onShare,
            accessibilityLabel: t('finance.share_account'),
          },
        ]}
        accessibilityLabel={account.name}
      />
    </Animated.View>
  );
}

export function CuentasTabContent() {
  const { isLoading, accounts } = useFinanceAccountsData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const { singleColumn } = useResponsiveLayout();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<DashboardAccountRow | null>(null);
  const accountForm = useAccountForm();
  const reorderAccountsMutation = useConvexMutation(api['finance/accounts'].reorderAccounts);

  const openAccountModal = useCallback(() => {
    accountForm.resetForm();
    setShowAccountModal(true);
  }, [accountForm]);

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
      userId: (account as any).userId,
      parentAccountId: (account as any).parentAccountId,
      creditLimit: (account as any).creditLimit,
      paymentDay: (account as any).paymentDay,
      resetDay: (account as any).resetDay,
      installmentMonths: (account as any).installmentMonths,
      interestRate: (account as any).interestRate,
    });
    setShowAccountModal(true);
  }, [accountForm]);

  const handleReorder = useCallback((orderedKeys: string[]) => {
    const visibleIds = new Set(accounts.map((a: any) => a.accountId));
    const filteredKeys = orderedKeys.filter((id) => visibleIds.has(id));
    reorderAccountsMutation({
      accounts: filteredKeys.map((id, index) => ({ id: id as any, order: index })),
    });
  }, [reorderAccountsMutation, accounts]);

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <Body>{t('common.loading')}</Body>
      </View>
    );
  }

  return (
    <>
      <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button label={`+ ${t('finance.add_account')}`} variant="secondary" fullWidth={false} onPress={openAccountModal} />
        </View>
      </View>

      {accounts.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_accounts')} actionLabel={t('finance.add_account')} onAction={openAccountModal} />
        </View>
      )}

      <SortableList
        data={accounts}
        itemHeight={ACCOUNT_ROW_ESTIMATE}
        keyExtractor={(account: DashboardAccountRow) => account.accountId}
        onReorder={handleReorder}
        renderItem={(account: DashboardAccountRow, isDragging: boolean) => {
          const isOwned = currentUserId === (account as any).userId;
          const isShared = !isOwned;
          return (
            <AccountRow
              account={account}
              allAccounts={accounts}
              isDragging={isDragging}
              isShared={isShared}
              onPress={isOwned ? () => openEditAccountModal(account) : undefined}
              onShare={() => openShareModal(account)}
            />
          );
        }}
      />

      <View style={{ height: 24 }} />
      <AccountFormModal
        visible={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        form={accountForm}
        availableAccounts={accounts.map((a: DashboardAccountRow) => ({ id: a.accountId, name: a.name, type: a.type }))}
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
  sectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
    rowGap: 8,
    columnGap: 8,
  },
  sectionHeaderStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
});
