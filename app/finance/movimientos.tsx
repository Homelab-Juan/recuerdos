import { RouteErrorBoundary } from '@/ui/components/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { MovimientosScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceMovimientosRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.transactions')}>
        <MovimientosScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
