import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { OverviewScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceOverviewRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.dashboard')}>
        <OverviewScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
