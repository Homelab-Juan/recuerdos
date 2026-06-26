import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { MovimientosScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceMovimientosRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.transactions')}>
      <MovimientosScreen />
    </RouteErrorBoundary>
  );
}
