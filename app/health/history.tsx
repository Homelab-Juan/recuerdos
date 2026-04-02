import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { devHealthLog } from '@/domains/health/devLog';
import { HealthHistoryScreen } from '@/domains/health/historyScreen';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { useEffect } from 'react';

export default function HealthHistoryRoute() {
  useEffect(() => {
    if (!__DEV__) return;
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
