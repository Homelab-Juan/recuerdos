import { useViewer } from '@/shared/hooks/useViewer';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { Body, Button, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Screen } from '@/shared/ui/layout';
import { useCallback, useState } from 'react';
import { Share2 } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { AccountFormModal, ShareAccountModal } from '../components/forms';
import { useAccountForm, useFinanceAccountsData } from '../hooks';
import { formatFinanceAmount } from '../utils';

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
  onPress,
  onShare,
}: {
  account: DashboardAccountRow;
  allAccounts: DashboardAccountRow[];
  isShared: boolean;
  onPress?: () => void;
  onShare: () => void;
}) {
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

  return (
    <DataCard
      title={account.name}
      shared={isShared}
      meta={meta}
      amount={{ label: t('finance.current_balance'), value: formatFinanceAmount(account.balance) }}
      onPress={onPress}
      actions={[
        {
          icon: <Share2 size={16} />,
          tone: 'neutral',
          onPress: onShare,
          accessibilityLabel: t('finance.share_account'),
        },
      ]}
      accessibilityLabel={account.name}
    >
      {isCredit && creditLimit !== undefined ? (
        <View style={{ gap: 2, marginTop: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Body color="subtext" style={{ fontSize: 12 }}>{t('finance.credit_limit')}</Body>
            <Body style={{ fontSize: 12, fontWeight: '600' }}>{formatFinanceAmount(creditLimit)}</Body>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Body color="danger" style={{ fontSize: 12 }}>{t('finance.spent')}</Body>
            <Body color="danger" style={{ fontSize: 12, fontWeight: '600' }}>{formatFinanceAmount(spent)}</Body>
          </View>
          {availableCredit !== null ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Body color="success" style={{ fontSize: 12 }}>{t('finance.available_credit')}</Body>
              <Body color="success" style={{ fontSize: 12, fontWeight: '600' }}>{formatFinanceAmount(availableCredit)}</Body>
            </View>
          ) : null}
        </View>
      ) : null}
      {!isCredit && remainingAfterCredit !== null ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
          <Body color="subtext" style={{ fontSize: 12 }}>{t('finance.available_after_credit')}</Body>
          <Body
            style={{ fontSize: 12, fontWeight: '600' }}
            color={remainingAfterCredit >= 0 ? 'text' : 'danger'}
          >
            {formatFinanceAmount(remainingAfterCredit)}
          </Body>
        </View>
      ) : null}
    </DataCard>
  );
}

export function AccountsScreen() {
  const { isLoading, accounts } = useFinanceAccountsData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<DashboardAccountRow | null>(null);
  const accountForm = useAccountForm();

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
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.my_accounts').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_account')}`} variant="secondary" fullWidth={false} onPress={openAccountModal} />
        </View>

        {accounts.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_accounts')} actionLabel={t('finance.add_account')} onAction={openAccountModal} />
          </View>
        )}

        <View style={styles.accountGrid}>
          {accounts.map((account: DashboardAccountRow) => {
            const isOwned = currentUserId === (account as any).userId;
            const isShared = !isOwned;
            return (
              <AccountRow
                key={account.accountId}
                account={account}
                allAccounts={accounts}
                isShared={isShared}
                onPress={isOwned ? () => openEditAccountModal(account) : undefined}
                onShare={() => openShareModal(account)}
              />
            );
          })}
        </View>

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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  accountGrid: {
    flexDirection: 'column',
    paddingHorizontal: 12,
    gap: 8,
  },
});
