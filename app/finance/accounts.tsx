import { AccountsScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceAccountsRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.accounts')}>
      <AccountsScreen />
    </RouteErrorBoundary>
  );
}
