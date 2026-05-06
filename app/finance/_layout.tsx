import { CuentasScreen, useFinanceSetupStatus } from '@/domains/finance';
import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { Slot } from 'expo-router';

function FinanceLayoutContent() {
  const { isLoading, hasAccounts } = useFinanceSetupStatus();

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <Body>{t('common.loading')}</Body>
      </Screen>
    );
  }

  if (!hasAccounts) {
    return <CuentasScreen setupMode />;
  }

  return <Slot />;
}

export default function FinanceLayout() {
  return (
    <ProtectedRoute>
      <FinanceScopeProvider>
        <FinanceLayoutContent />
      </FinanceScopeProvider>
    </ProtectedRoute>
  );
}
