import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { useFontScale } from '@/shared/hooks';
import { useViewer } from '@/lib/auth';
import { Badge, Body, Caption, EmptyState, IconButton, ScreenSkeleton, TitleM } from '@/shared/ui/components';
import { SortableList } from '@/shared/ui/components/SortableList';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  CornerDownRight,
  CreditCard,
  GripVertical,
  Landmark,
  Pencil,
  PiggyBank,
  RefreshCw,
  Share2,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { AccountFormModal, AccountScreenFab, ShareAccountModal } from '../components';
import { useAccountForm, useBillingCycleRepair, useFinanceAccountsData } from '../hooks';
import { usePersistedOrder } from '../hooks/usePersistedOrder';
import type { FinanceAccountType } from '../types/finance.types';
import { formatFinanceAmount, formatFinanceSignedAmount } from '../utils';

type DashboardAccountRow = ReturnType<typeof useFinanceAccountsData>['accounts'][number];

function getAccountTypeLabel(type?: string): string {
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
      return type ?? '';
  }
}

function getAccountTypeBadgeTone(type?: string): 'neutral' | 'primary' | 'success' | 'danger' {
  switch (type) {
    case 'savings':
      return 'success';
    case 'investment':
      return 'primary';
    case 'credit':
      return 'primary';
    default:
      return 'neutral';
  }
}

function getAccountIcon(type?: string) {
  switch (type) {
    case 'checking':
      return Landmark;
    case 'savings':
      return PiggyBank;
    case 'investment':
      return TrendingUp;
    case 'credit':
      return CreditCard;
    default:
      return Wallet;
  }
}

function AccountCardRow({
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
  // useTheme remainder: lucide icon `color` props take strings, not vars;
  // shadowColor uses the theme token (no bridge utility for shadows).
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

  const creditRatio = isCredit && creditLimit && creditLimit > 0
    ? Math.min(1, Math.max(0, spent / creditLimit))
    : 0;
  const creditPercent = Math.round(creditRatio * 100);

  const parentAccount = isCredit && (account as any).parentAccountId
    ? allAccounts.find((a) => a.accountId === (account as any).parentAccountId)
    : null;

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const IconComponent = getAccountIcon(account.type);

  return (
    <Animated.View style={animatedStyle}>
      <TouchableOpacity
        activeOpacity={onPress ? 0.75 : 1}
        onPress={onPress}
        className="border-border bg-card"
        style={[
          styles.accountCard,
          {
            shadowColor: colors.shadow ?? '#000',
          },
        ]}
      >
        {/* Card Header */}
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={{ marginRight: 2 }}>
              <GripVertical size={18} color={colors.subtext} />
            </View>
            <View style={styles.iconBadge} className="bg-input-bg">
              <IconComponent size={16} color={colors.text} />
            </View>
            <TitleM style={styles.accountTitle}>{account.name}</TitleM>
            <Badge
              tone={getAccountTypeBadgeTone(account.type)}
              label={getAccountTypeLabel(account.type)}
            />
            {isShared ? (
              <View style={{ marginLeft: 2 }}>
                <Users size={15} color={colors.subtext} />
              </View>
            ) : null}
          </View>

          <View style={styles.headerActions}>
            <IconButton
              icon={<Pencil size={15} />}
              tone="edit"
              onPress={onPress ?? (() => {})}
              accessibilityLabel={t('finance.edit_account')}
              style={styles.actionButton}
            />
            {showRepair && onRepair ? (
              <IconButton
                icon={<RefreshCw size={15} />}
                tone="edit"
                onPress={onRepair}
                accessibilityLabel={t('finance.repair_cycle')}
                style={styles.actionButton}
              />
            ) : null}
            <IconButton
              icon={<Share2 size={15} />}
              tone="neutral"
              onPress={onShare}
              accessibilityLabel={t('finance.share_account')}
              style={styles.actionButton}
            />
          </View>
        </View>

        {/* Metrics Grid */}
        <View style={styles.metricsGrid}>
          {isCredit ? (
            <>
              {/* 1. Gastado */}
              <View style={styles.metricCell}>
                <Caption color="subtext" style={styles.metricLabel}>
                  {t('finance.spent').toUpperCase()}
                </Caption>
                <Body className="text-danger" style={[styles.metricValue, { fontWeight: '700' }]}>
                  {formatFinanceAmount(spent)}
                </Body>
              </View>

              {/* 2. Disponible */}
              <View style={styles.metricCell}>
                <Caption color="subtext" style={styles.metricLabel}>
                  {t('finance.available_credit').toUpperCase()}
                </Caption>
                <Body className="text-text" style={[styles.metricValue, { fontWeight: '600' }]}>
                  {availableCredit !== null ? formatFinanceAmount(availableCredit) : '—'}
                </Body>
              </View>

              {/* 3. Límite */}
              <View style={styles.metricCell}>
                <Caption color="subtext" style={styles.metricLabel}>
                  {t('finance.credit_limit').toUpperCase()}
                </Caption>
                <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '600' }]}>
                  {creditLimit ? formatFinanceAmount(creditLimit) : '—'}
                </Body>
              </View>
            </>
          ) : (
            <>
              {/* 1. Saldo actual */}
              <View style={styles.metricCell}>
                <Caption color="subtext" style={styles.metricLabel}>
                  {t('finance.current_balance').toUpperCase()}
                </Caption>
                <Body
                  className={account.balance < 0 ? 'text-danger' : 'text-text'}
                  style={[
                    styles.metricValue,
                    {
                      fontWeight: '700',
                    },
                  ]}
                >
                  {formatFinanceSignedAmount(account.balance)}
                </Body>
              </View>

              {/* 2. Deuda tarjetas (if checking with child credits) or Tipo */}
              {childCreditAccounts.length > 0 ? (
                <View style={styles.metricCell}>
                  <Caption color="subtext" style={styles.metricLabel}>
                    {t('finance.child_credit_debt').toUpperCase()}
                  </Caption>
                  <Body className="text-danger" style={[styles.metricValue, { fontWeight: '600' }]}>
                    {formatFinanceAmount(totalCreditDebt)}
                  </Body>
                </View>
              ) : (
                <View style={styles.metricCell}>
                  <Caption color="subtext" style={styles.metricLabel}>
                    {t('finance.account_type').toUpperCase()}
                  </Caption>
                  <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '500' }]}>
                    {getAccountTypeLabel(account.type)}
                  </Body>
                </View>
              )}

              {/* 3. Disponible tras crédito (if children) or Moneda */}
              {childCreditAccounts.length > 0 ? (
                <View style={styles.metricCell}>
                  <Caption color="subtext" style={styles.metricLabel}>
                    {t('finance.available_credit').toUpperCase()}
                  </Caption>
                  <Body
                    className={(remainingAfterCredit ?? 0) < 0 ? 'text-danger' : 'text-primary'}
                    style={[
                      styles.metricValue,
                      {
                        fontWeight: '700',
                      },
                    ]}
                  >
                    {remainingAfterCredit !== null ? formatFinanceAmount(remainingAfterCredit) : '—'}
                  </Body>
                </View>
              ) : (
                <View style={styles.metricCell}>
                  <Caption color="subtext" style={styles.metricLabel}>
                    {t('finance.currency').toUpperCase()}
                  </Caption>
                  <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '500' }]}>
                    {account.currency?.toUpperCase() || 'EUR'}
                  </Body>
                </View>
              )}
            </>
          )}
        </View>

        {/* Credit Progress & Auto-Debit Tag */}
        {isCredit && creditLimit ? (
          <View style={styles.progressContainer}>
            <View style={styles.track} className="bg-border">
              <View
                style={[
                  styles.bar,
                  {
                    width: `${Math.min(100, creditPercent)}%`,
                  },
                ]}
                className="bg-danger"
              />
            </View>
            <View style={styles.progressFooter}>
              <Caption color="subtext">
                {`${creditPercent}% ${t('finance.spent')} · ${t('finance.credit_limit')}: ${formatFinanceAmount(creditLimit)}`}
              </Caption>
              {parentAccount ? (
                <View style={styles.autoDebitPill} className="bg-input-bg">
                  <CornerDownRight size={12} color={colors.subtext} style={{ marginRight: 4 }} />
                  <Caption color="subtext" style={{ fontSize: 11, fontWeight: '600' }}>
                    {t('finance.credit_auto_debit', { account: parentAccount.name })}
                  </Caption>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </TouchableOpacity>
    </Animated.View>
  );
}

const ACCOUNT_ORDER_KEY = 'finance:account-order:v1';
const ACCOUNT_ITEM_HEIGHT = 138;

export function AccountsScreen() {
  const readyMarked = useRef(false);
  // useTheme remainder: shadowColor uses the theme token (no bridge utility for shadows).
  const { colors } = useTheme();
  const { isLoading, accounts } = useFinanceAccountsData();

  useEffect(() => {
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

  const totals = useMemo(() => {
    let totalLiquid = 0;
    let totalCredit = 0;
    for (const acc of accounts) {
      if (acc.type === 'credit') {
        totalCredit += Math.abs(acc.balance ?? 0);
      } else {
        totalLiquid += acc.balance ?? 0;
      }
    }
    return { totalLiquid, totalCredit };
  }, [accounts]);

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
    // Boundary: dashboard rows carry branded local ids (the synced convexId
    // at runtime); the account form layer is Convex-Id-typed.
    accountForm.loadForEditing({
      accountId: account.accountId as unknown as Id<'finance_accounts'>,
      name: account.name,
      type: account.type as FinanceAccountType,
      currency: account.currency,
      userId: account.userId as unknown as Id<'users'>,
      parentAccountId: account.parentAccountId as unknown as Id<'finance_accounts'> | undefined,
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
    return <ScreenSkeleton rows={4} />;
  }

  return (
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        {/* Top Summary Card */}
        {accounts.length > 0 ? (
          <View style={styles.topSummaryWrapper}>
            <View
              className="border-border bg-card"
              style={[
                styles.summaryCard,
                {
                  shadowColor: colors.shadow ?? '#000',
                },
              ]}
            >
              <View style={styles.summaryCol}>
                <Caption color="subtext" style={styles.summaryLabel}>
                  {t('finance.total_accounts_balance').toUpperCase()}
                </Caption>
                <Body className="text-text" style={styles.summaryTotalAmount}>
                  {formatFinanceAmount(totals.totalLiquid)}
                </Body>
              </View>

              <View style={styles.summaryDivider} className="bg-border" />

              <View style={styles.summaryCol}>
                <Caption color="subtext" style={styles.summaryLabel}>
                  {t('finance.total_credit_debt').toUpperCase()}
                </Caption>
                <Body
                  className={totals.totalCredit > 0 ? 'text-danger' : 'text-text'}
                  style={styles.summaryTotalAmount}
                >
                  {formatFinanceAmount(totals.totalCredit)}
                </Body>
              </View>

              <View style={styles.summarySortActions}>
                <IconButton
                  icon={<ArrowDownWideNarrow size={15} />}
                  tone="neutral"
                  onPress={() => sortAccounts('high')}
                  accessibilityLabel={t('finance.sort_balance_high')}
                  style={styles.summarySortBtn}
                />
                <IconButton
                  icon={<ArrowUpWideNarrow size={15} />}
                  tone="neutral"
                  onPress={() => sortAccounts('low')}
                  accessibilityLabel={t('finance.sort_balance_low')}
                  style={styles.summarySortBtn}
                />
              </View>
            </View>
          </View>
        ) : null}

        {accounts.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState
              title={t('finance.no_accounts')}
              actionLabel={t('finance.add_account')}
              onAction={openAccountModal}
            />
          </View>
        )}

        {sortedAccounts.length > 0 && (
          <SortableList
            data={sortedAccounts}
            itemHeight={(account) =>
              Math.round(
                (account.type === 'credit' && (account as any).creditLimit ? 180 : ACCOUNT_ITEM_HEIGHT) *
                  fontScale,
              )
            }
            keyExtractor={(account: DashboardAccountRow) => account.accountId}
            onReorder={handleReorder}
            renderItem={(account, isDragging) => {
              const isOwned = currentUserId === (account as any).userId;
              const isShared = !isOwned;
              const showRepair = isOwned && account.type === 'credit' && needsRepair(account.accountId);
              return (
                <View style={{ paddingVertical: 6 }}>
                  <AccountCardRow
                    account={account}
                    allAccounts={sortedAccounts}
                    isShared={isShared}
                    isDragging={isDragging}
                    onPress={
                      isOwned
                        ? () => {
                            if (dragGuardRef.current) return;
                            openEditAccountModal(account);
                          }
                        : undefined
                    }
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
        availableAccounts={accounts.map((a: DashboardAccountRow) => ({
          id: a.accountId as unknown as Id<'finance_accounts'>,
          name: a.name,
          type: a.type,
        }))}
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
  topSummaryWrapper: {
    paddingHorizontal: 4,
    marginBottom: 12,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  summaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  summaryDivider: {
    width: 1,
    height: 40,
    marginHorizontal: 14,
  },
  summaryTotalAmount: {
    fontSize: 20,
    fontWeight: '800',
  },
  summarySortActions: {
    flexDirection: 'row',
    gap: 4,
    marginLeft: 8,
  },
  summarySortBtn: {
    width: 34,
    height: 34,
  },
  accountCard: {
    borderWidth: 1,
    borderRadius: 14,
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
  accountTitle: {
    fontSize: 16,
    fontWeight: '700',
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
  autoDebitPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
