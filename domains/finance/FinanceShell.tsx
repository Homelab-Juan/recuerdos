import { useFinanceSetupStatus } from '@/domains/finance/hooks/useFinanceSetupStatus';
import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { t } from '@/i18n';
import { Body, Button, EmptyState } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useAccountForm } from '@/domains/finance/hooks/useAccountForm';
import { AccountFormModal } from '@/domains/finance/components/forms';
import { useState } from 'react';
import { Slot } from 'expo-router';

function FinanceLayoutContent() {
  const { isLoading, hasAccounts } = useFinanceSetupStatus();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const accountForm = useAccountForm();

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <Body>{t('common.loading')}</Body>
      </Screen>
    );
  }

  if (!hasAccounts) {
    return (
      <>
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
        <AccountFormModal
          visible={showAccountModal}
          onClose={() => setShowAccountModal(false)}
          form={accountForm}
          availableAccounts={[]}
        />
      </>
    );
  }

  return <Slot />;
}

export function FinanceShell() {
  return (
    <FinanceScopeProvider>
      <FinanceLayoutContent />
    </FinanceScopeProvider>
  );
}
