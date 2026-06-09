import { RouteErrorBoundary } from '@/ui/components/RouteErrorBoundary';
import { PlanificacionScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinancePlanificacionRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.planning')}>
      <PlanificacionScreen />
    </RouteErrorBoundary>
  );
}
