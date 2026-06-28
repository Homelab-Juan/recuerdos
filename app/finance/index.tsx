import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { ResumenMovimientosScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceOverviewRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.dashboard')}>
      <ResumenMovimientosScreen />
    </RouteErrorBoundary>
  );
}
