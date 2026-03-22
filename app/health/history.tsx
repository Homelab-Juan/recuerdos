import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { devHealthLog } from '@/features/health/devLog';
import { HealthHistoryScreen } from '@/features/health/historyScreen';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { useEffect } from 'react';

export default function HealthHistoryRoute() {
  useEffect(() => {
    devHealthLog('route_health_history_mount');
    return () => devHealthLog('route_health_history_unmount');
  }, []);

  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('health.history_title')}>
        <HealthHistoryScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
