import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { OverviewScreen } from '@/domains/finance';
import { devFinanceLog } from '@/domains/finance/devLog';
import { t } from '@/i18n';
import { useEffect } from 'react';

export default function FinanceOverviewRoute() {
  useEffect(() => {
    if (!__DEV__) return;
    devFinanceLog('route_finance_mount');
    return () => devFinanceLog('route_finance_unmount');
  }, []);

  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('finance.dashboard')}>
        <OverviewScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
