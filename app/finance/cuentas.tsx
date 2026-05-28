import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { CuentasScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceCuentasRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.accounts')}>
        <CuentasScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
