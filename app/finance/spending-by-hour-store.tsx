import { SpendingByHourStoreView } from '@/domains/finance/views/spending-by-hour-store/SpendingByHourStoreView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceSpendingByHourStoreRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.spending_by_hour_store_title')}>
      <SpendingByHourStoreView />
    </RouteErrorBoundary>
  );
}
