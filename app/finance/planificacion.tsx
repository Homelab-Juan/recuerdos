import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { PlanificacionScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function FinancePlanificacionRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.planning')}>
        <PlanificacionScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
