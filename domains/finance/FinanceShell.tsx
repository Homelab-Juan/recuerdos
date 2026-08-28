import { useFinanceSetupStatus } from '@/domains/finance/hooks/useFinanceSetupStatus';
import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { t } from '@/i18n';
import { Body, Button, EmptyState } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useAccountForm } from '@/domains/finance/hooks/useAccountForm';
import { AccountFormModal } from '@/domains/finance/components/forms';
import { useState } from 'react';
import { View } from 'react-native';
import { Slot } from 'expo-router';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import {
  isFinancePersistentTabPath,
  isFinanceSecondaryPath,
  normalizeFinancePath,
} from './constants/tabRoutes';
import { usePathname } from 'expo-router';
import { BudgetScreen } from './screens/BudgetScreen';
import { ConfigurationScreen } from './screens/ConfigurationScreen';
import { RecurrentesScreen } from './screens/RecurrentesScreen';
import { ResumenMovimientosScreen } from './screens/ResumenMovimientosScreen';
import { WealthScreen } from './screens/WealthScreen';

const persistentTabs = [
  { path: '/finance', Screen: ResumenMovimientosScreen, contextLabel: 'finance.dashboard' },
  { path: '/finance/budget', Screen: BudgetScreen, contextLabel: 'finance.budget_title' },
  { path: '/finance/wealth', Screen: WealthScreen, contextLabel: 'wealth.title' },
  { path: '/finance/recurrentes', Screen: RecurrentesScreen, contextLabel: 'finance.recurring' },
  { path: '/finance/configuration', Screen: ConfigurationScreen, contextLabel: 'finance.configuration' },
] as const;

function PersistentFinanceTabs({ pathname }: { pathname: string }) {
  return (
    <View style={{ flex: 1 }}>
      {persistentTabs.map(({ path, Screen, contextLabel }) => (
        <View key={path} style={{ flex: 1, display: pathname === path ? 'flex' : 'none' }}>
          <RouteErrorBoundary contextLabel={t(contextLabel)}>
            <Screen />
          </RouteErrorBoundary>
        </View>
      ))}
    </View>
  );
}

function FinanceRouteContent() {
  const pathname = usePathname();

  if (isFinancePersistentTabPath(pathname)) {
    return <PersistentFinanceTabs pathname={normalizeFinancePath(pathname)} />;
  }

  return isFinanceSecondaryPath(pathname) ? <Slot /> : null;
}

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

  return <FinanceRouteContent />;
}

export function FinanceShell() {
  return (
    <FinanceScopeProvider>
      <FinanceLayoutContent />
    </FinanceScopeProvider>
  );
}
