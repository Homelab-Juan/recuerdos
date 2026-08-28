import { SwipeableTabs, FloatingActionButton } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useRef } from 'react';
import { View } from 'react-native';
import { Body, EmptyState } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { OverviewScreen } from '@/domains/finance/screens/OverviewScreen';
import { TransactionsScreen, type TransactionsScreenHandle } from '@/domains/finance/screens/TransactionsScreen';
import { useFinanceSetupStatus } from '@/domains/finance/hooks/useFinanceSetupStatus';
import { useAccountForm } from '@/domains/finance/hooks/useAccountForm';
import { AccountFormModal } from '@/domains/finance/components/forms';
import { useState } from 'react';

export function ResumenMovimientosScreen() {
  const transactionsRef = useRef<TransactionsScreenHandle>(null);
  const { isLoading, hasAccounts } = useFinanceSetupStatus();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const accountForm = useAccountForm();

  const setupContent = isLoading ? (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <Body>{t('common.loading')}</Body>
    </Screen>
  ) : (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <EmptyState
        title={t('finance.no_accounts')}
        actionLabel={t('finance.add_account')}
        onAction={() => {
          accountForm.resetForm();
          setShowAccountModal(true);
        }}
      />
    </Screen>
  );

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0} financeCompatibility>
        <SwipeableTabs.Screen title={t('finance.dashboard')}>
          {hasAccounts ? <OverviewScreen /> : setupContent}
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('finance.transactions')}>
          <TransactionsScreen ref={transactionsRef} />
        </SwipeableTabs.Screen>
      </SwipeableTabs>

      <FloatingActionButton onPress={() => transactionsRef.current?.openNewTransaction()} />
      <AccountFormModal
        visible={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        form={accountForm}
        availableAccounts={[]}
      />
    </View>
  );
}
