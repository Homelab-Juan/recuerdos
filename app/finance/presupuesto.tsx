import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { PresupuestoScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinancePresupuestoRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.planning')}>
        <PresupuestoScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
