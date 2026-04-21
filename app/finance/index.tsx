import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { OverviewScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceOverviewRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.dashboard')}>
      <OverviewScreen />
    </RouteErrorBoundary>
  );
}
