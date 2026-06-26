import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { TransactionsScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceTransactionsRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.transactions')}>
      <TransactionsScreen />
    </RouteErrorBoundary>
  );
}
