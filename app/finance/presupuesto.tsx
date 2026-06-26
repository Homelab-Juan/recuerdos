import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { PresupuestoScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinancePresupuestoRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.budget_title')}>
      <PresupuestoScreen />
    </RouteErrorBoundary>
  );
}