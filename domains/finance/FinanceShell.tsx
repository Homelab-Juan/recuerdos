import { CuentasScreen } from '@/domains/finance/screens/CuentasScreen';
import { useFinanceSetupStatus } from '@/domains/finance/hooks/useFinanceSetupStatus';
import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { t } from '@/i18n';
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

export function FinanceShell() {
  return (
    <FinanceScopeProvider>
      <FinanceLayoutContent />
    </FinanceScopeProvider>
  );
}
