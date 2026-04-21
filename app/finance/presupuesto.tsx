import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { PresupuestoScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinancePresupuestoRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.planning')}>
      <PresupuestoScreen />
    </RouteErrorBoundary>
  );
}
