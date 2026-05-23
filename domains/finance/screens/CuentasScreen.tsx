import { GripVertical, Share2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { SortableList } from '@/components/ui/SortableList';
import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { Body, Button, Caption, EmptyState, IconButton, Micro, ScreenHeader, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';

import { AccountFormModal, ShareAccountModal } from '../components/forms';
import { useAccountForm, useFinanceAccountsData } from '../hooks';
import { formatFinanceAmount } from '../utils';

type FinanceAccountsData = ReturnType<typeof useFinanceAccountsData>;
type DashboardAccountRow = FinanceAccountsData['accounts'][number];

const ACCOUNT_TYPE_ICONS: Record<string, string> = {
  checking: '🏦',
  savings: '💰',
  investment: '',
  credit: '💳',
};

const ACCOUNT_ROW_ESTIMATE = 80;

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

function AccountRow({ account, allAccounts, isDragging, onPress, onShare }: {
  account: DashboardAccountRow;
  allAccounts: DashboardAccountRow[];
  isDragging: boolean;
  onPress?: () => void;
  onShare: () => void;
}) {
  const { colors } = useTheme();
  const icon = ACCOUNT_TYPE_ICONS[account.type ?? 'checking'] ?? '';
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

  const content = (
    <>
      <GripVertical size={18} color={colors.subtext} />
      <View style={[styles.accountIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.accountIcon}>{icon}</Text>
      </View>
      <View style={styles.accountInfo}>
        <Body style={styles.accountName}>{account.name}</Body>
        <Caption color="subtext" style={styles.accountType}>{typeLabel}</Caption>
        {isCredit && creditLimit !== undefined && (
          <>
            <Caption color="subtext" style={styles.creditInfo}>
              {t('finance.credit_limit')}: {formatFinanceAmount(creditLimit)}
            </Caption>
            <Caption color="danger" style={styles.creditInfo}>
              {t('finance.spent')}: {formatFinanceAmount(spent)}
            </Caption>
            {availableCredit !== null && (
              <Caption color="primary" style={styles.availableCredit}>
                {t('finance.available_credit')}: {formatFinanceAmount(availableCredit)}
              </Caption>
            )}
          </>
        )}
        {!isCredit && remainingAfterCredit !== null && (
          <Caption color={remainingAfterCredit >= 0 ? 'subtext' : 'danger'} style={styles.creditInfo}>
            {t('finance.available_after_credit')}: {formatFinanceAmount(remainingAfterCredit)}
          </Caption>
        )}
      </View>
    </>
  );

  return (
    <Animated.View style={animatedStyle}>
      <ThemedCard style={styles.accountCard}>
        <View style={styles.accountRowInner}>
          <Pressable onPress={onPress} style={styles.accountRowPressable}>
            {content}
          </Pressable>
          <View style={styles.accountActions}>
            <Body style={styles.accountBalance}>{formatFinanceAmount(account.balance)}</Body>
            <IconButton
              icon={<Share2 size={18} />}
              tone="primary"
              onPress={onShare}
              accessibilityLabel={t('finance.share_account')}
            />
          </View>
        </View>
      </ThemedCard>
    </Animated.View>
  );
}

type CuentasScreenProps = {
  setupMode?: boolean;
};

export function CuentasScreen({ setupMode = false }: CuentasScreenProps) {
  const { isLoading, accounts } = useFinanceAccountsData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<DashboardAccountRow | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);
  const accountForm = useAccountForm();
  const migrateMutation = useConvexMutation(api['finance/migrations'].migrateInitialBalancesToTransactions);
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
    const ownedAccounts = accounts.filter((a: any) => a.userId === currentUserId);
    const ownedIds = new Set(ownedAccounts.map((a: any) => a.accountId));
    const filteredKeys = orderedKeys.filter((id) => ownedIds.has(id));
    reorderAccountsMutation({
      accounts: filteredKeys.map((id, index) => ({ id: id as any, order: index })),
    });
  }, [reorderAccountsMutation, accounts, currentUserId]);

  const runMigration = useCallback(async () => {
    Alert.alert(
      'Migrar saldos iniciales',
      'Se crearán movimientos "Inicial" para las cuentas que tengan saldo inicial pero no tengan transacción. ¿Continuar?',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: 'Migrar',
          onPress: async () => {
            setIsMigrating(true);
            try {
              const result = await migrateMutation({});
              Alert.alert(
                'Migración completada',
                `Escaneadas: ${result.scanned}\nMigradas: ${result.migrated}\nOmitidas: ${result.skipped}\nErrores: ${result.errors}`,
              );
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo ejecutar la migración');
            } finally {
              setIsMigrating(false);
            }
          },
        },
      ],
    );
  }, [migrateMutation]);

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
        <ScreenHeader
          title={t('finance.accounts').toUpperCase()}
          subtitle={setupMode ? t('finance.setup_subtitle') : t('finance.accounts_subtitle')}
          variant="label"
        />

        <View style={styles.sectionHeader}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="🔄 Migrar" variant="secondary" fullWidth={false} onPress={runMigration} disabled={isMigrating} />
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
            return (
              <AccountRow
                account={account}
                allAccounts={accounts}
                isDragging={isDragging}
                onPress={isOwned ? () => openEditAccountModal(account) : undefined}
                onShare={() => openShareModal(account)}
              />
            );
          }}
        />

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
    </>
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
  accountCard: {
    marginHorizontal: 16,
  },
  accountRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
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
    marginLeft: 8,
    marginRight: 14,
  },
  accountIcon: { fontSize: 24 },
  accountInfo: { flex: 1 },
  accountName: {
    marginBottom: 3,
  },
  accountType: {},
  creditInfo: {
    marginTop: 2,
  },
  availableCredit: {
    marginTop: 2,
    fontWeight: '600',
  },
  accountBalance: {
    fontWeight: '700',
  },
  accountActions: {
    alignItems: 'flex-end',
    gap: 10,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
