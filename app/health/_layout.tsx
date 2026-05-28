import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { devHealthLog } from '@/domains/health/devLog';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { useEffect } from 'react';
import { Slot } from 'expo-router';

export default function HealthLayout() {
  useEffect(() => {
    if (!__DEV__) return;
    devHealthLog('route_health_mount');
    return () => devHealthLog('route_health_unmount');
  }, []);

  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('tabs.health')}>
        <Slot />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}