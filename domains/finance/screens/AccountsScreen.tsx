import { t } from '@/i18n';
import { useFontScale } from '@/shared/hooks';
import { useViewer } from '@/shared/hooks/useViewer';
import { Body, Caption, EmptyState, IconButton } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { SortableList } from '@/shared/ui/components/SortableList';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, GripVertical, Pencil, RefreshCw, Share2 } from 'lucide-react-native';
import React, { useCallback, useRef, useState } from 'react';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { Alert, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { AccountFormModal, AccountScreenFab, ShareAccountModal } from '../components';
import { useAccountForm, useBillingCycleRepair, useFinanceAccountsData } from '../hooks';
import type { FinanceAccountType } from '../types/finance.types';
import { usePersistedOrder } from '../hooks/usePersistedOrder';
import { formatFinanceAmount, formatFinanceSignedAmount } from '../utils';

type DashboardAccountRow = ReturnType<typeof useFinanceAccountsData>['accounts'][number];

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
  isShared,
  isDragging,
  onPress,
  onShare,
  showRepair = false,
  onRepair,
}: {
  account: DashboardAccountRow;
  allAccounts: DashboardAccountRow[];
  isShared: boolean;
  isDragging?: boolean;
  onPress?: () => void;
  onShare: () => void;
  showRepair?: boolean;
  onRepair?: () => void;
}) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);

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

  const meta: { label: string; value: string; valueColor?: 'text' | 'subtext' | 'primary' | 'danger' | 'success' }[] = [
    { label: t('finance.account_type').toUpperCase(), value: getAccountTypeLabel(account.type ?? 'checking') },
  ];

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        title={account.name}
        shared={isShared}
        density="compact"
        meta={meta}
        headerValue={{
          value: formatFinanceSignedAmount(account.balance),
          valueColor: account.balance < 0 ? 'danger' : undefined,
        }}
        leading={<GripVertical size={18} color={colors.subtext} />}
        onPress={onPress}
        actions={[
          { icon: <Pencil size={16} />, tone: 'edit' as const, onPress: onPress ?? (() => {}), accessibilityLabel: t('finance.edit_account') },
          ...(showRepair && onRepair
            ? [{ icon: <RefreshCw size={16} />, tone: 'edit' as const, onPress: onRepair, accessibilityLabel: t('finance.repair_cycle') }]
            : []),
          { icon: <Share2 size={16} />, tone: 'neutral' as const, onPress: onShare, accessibilityLabel: t('finance.share_account') },
        ]}
        actionsDirection="row"
        accessibilityLabel={account.name}
      >
        {isCredit && creditLimit !== undefined ? (
          <View style={{ gap: 2 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Caption color="subtext">{t('finance.credit_limit')}</Caption>
              <Caption style={{ fontWeight: '600' }}>{formatFinanceAmount(creditLimit)}</Caption>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Caption color="danger">{t('finance.spent')}</Caption>
              <Caption color="danger" style={{ fontWeight: '600' }}>{formatFinanceAmount(spent)}</Caption>
            </View>
            {availableCredit !== null ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Caption color="success">{t('finance.available_credit')}</Caption>
                <Caption color="success" style={{ fontWeight: '600' }}>{formatFinanceAmount(availableCredit)}</Caption>
              </View>
            ) : null}
          </View>
        ) : null}
        {!isCredit && remainingAfterCredit !== null ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Caption color="subtext">{t('finance.available_after_credit')}</Caption>
            <Caption
              style={{ fontWeight: '600' }}
              color={remainingAfterCredit >= 0 ? 'text' : 'danger'}
            >
              {formatFinanceAmount(remainingAfterCredit)}
            </Caption>
          </View>
        ) : null}
      </DataCard>
    </Animated.View>
  );
}

const ACCOUNT_ORDER_KEY = 'finance:account-order:v1';

const ACCOUNT_ITEM_HEIGHT = 140;

export function AccountsScreen() {
  const readyMarked = useRef(false);
  const { isLoading, accounts } = useFinanceAccountsData();
  React.useEffect(() => {
    if (!readyMarked.current && !isLoading && accounts !== undefined) {
      readyMarked.current = true;
      markPerformanceOnce('finance.accounts-ready');
    }
  }, [accounts, isLoading]);
  const fontScale = useFontScale();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<DashboardAccountRow | null>(null);
  const accountForm = useAccountForm();
  const dragGuardRef = useRef(false);

  const { sorted: sortedAccounts, setOrder: setAccountOrder } = usePersistedOrder<DashboardAccountRow>(
    ACCOUNT_ORDER_KEY,
    accounts,
    (a) => a.accountId,
  );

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

  const { needsRepair, repair: repairBillingCycle } = useBillingCycleRepair();

  const runRepair = useCallback(
    async (account: DashboardAccountRow) => {
      try {
        const result = await repairBillingCycle(account.accountId);
        const resultKey =
          result.status === 'reconstructed'
            ? 'finance.repair_cycle_result_reconstructed'
            : result.status === 'opened'
              ? 'finance.repair_cycle_result_opened'
              : result.status === 'reset'
                ? 'finance.repair_cycle_result_reset'
                : result.status === 'closed'
                  ? 'finance.repair_cycle_result_closed'
                  : result.status === 'pending_payment'
                    ? 'finance.repair_cycle_result_pending_payment'
                    : result.status === 'missing_config'
                      ? 'finance.repair_cycle_result_missing_config'
                      : 'finance.repair_cycle_result_current';
        Alert.alert(t('finance.repair_cycle_success_title'), t(resultKey));
      } catch (err) {
        Alert.alert(t('finance.repair_cycle_error_title'), resolveErrorMessage(err));
      }
    },
    [repairBillingCycle],
  );

  const handleRepair = useCallback(
    (account: DashboardAccountRow) => {
      Alert.alert(
        t('finance.repair_cycle_confirm_title'),
        t('finance.repair_cycle_confirm_body'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('finance.repair_cycle'), onPress: () => void runRepair(account) },
        ],
      );
    },
    [runRepair],
  );

  const openEditAccountModal = useCallback((account: DashboardAccountRow) => {
    accountForm.loadForEditing({
      accountId: account.accountId,
      name: account.name,
      type: account.type as FinanceAccountType,
      currency: account.currency,
      userId: account.userId,
      parentAccountId: account.parentAccountId,
      creditLimit: account.creditLimit,
      paymentDay: account.paymentDay,
      resetDay: account.resetDay,
      installmentMonths: account.installmentMonths,
      interestRate: account.interestRate,
      closingTime: account.closingTime,
      timezone: account.timezone,
    });
    setShowAccountModal(true);
  }, [accountForm]);

  const handleReorder = useCallback(
    (orderedKeys: string[]) => {
      dragGuardRef.current = true;
      setTimeout(() => { dragGuardRef.current = false; }, 300);
      setAccountOrder(orderedKeys);
    },
    [setAccountOrder],
  );

  const sortAccounts = useCallback(
    (direction: 'high' | 'low') => {
      const sorted = [...accounts].sort((a, b) =>
        direction === 'high' ? (b.balance ?? 0) - (a.balance ?? 0) : (a.balance ?? 0) - (b.balance ?? 0),
      );
      setAccountOrder(sorted.map((a) => a.accountId));
    },
    [accounts, setAccountOrder],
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
        <View style={styles.sectionHeader}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 }}>
            <IconButton
              icon={<ArrowDownWideNarrow size={14} />}
              tone="neutral"
              onPress={() => sortAccounts('high')}
              accessibilityLabel={t('finance.sort_balance_high')}
            />
            <IconButton
              icon={<ArrowUpWideNarrow size={14} />}
              tone="neutral"
              onPress={() => sortAccounts('low')}
              accessibilityLabel={t('finance.sort_balance_low')}
            />
          </View>
        </View>

        {accounts.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_accounts')} actionLabel={t('finance.add_account')} onAction={openAccountModal} />
          </View>
        )}

        {sortedAccounts.length > 0 && (
          <SortableList
            data={sortedAccounts}
            itemHeight={Math.round(ACCOUNT_ITEM_HEIGHT * fontScale)}
            keyExtractor={(account: DashboardAccountRow) => account.accountId}
            onReorder={handleReorder}
            renderItem={(account, isDragging, index, count) => {
              const isOwned = currentUserId === (account as any).userId;
              const isShared = !isOwned;
              const showRepair = isOwned && account.type === 'credit' && needsRepair(account.accountId);
              return (
                <View style={{ paddingVertical: 6 }}>
                  <AccountRow
                    account={account}
                    allAccounts={sortedAccounts}
                    isShared={isShared}
                    isDragging={isDragging}
                    onPress={isOwned ? () => {
                      if (dragGuardRef.current) return;
                      openEditAccountModal(account);
                    } : undefined}
                    onShare={() => openShareModal(account)}
                    showRepair={showRepair}
                    onRepair={showRepair ? () => handleRepair(account) : undefined}
                  />
                </View>
              );
            }}
          />
        )}

        <View style={{ height: 24 }} />
      </Screen>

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

      <AccountScreenFab onPress={openAccountModal} />
    </>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
