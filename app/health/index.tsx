import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { HealthDashboardScreen } from '@/features/health/dashboardScreen';
import { devHealthLog } from '@/features/health/devLog';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { useEffect } from 'react';

export default function HealthRoute() {
  useEffect(() => {
    devHealthLog('route_health_mount');
    return () => devHealthLog('route_health_unmount');
  }, []);

  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('tabs.health')}>
        <HealthDashboardScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
