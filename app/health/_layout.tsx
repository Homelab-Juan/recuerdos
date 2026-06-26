import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Slot } from 'expo-router';

export default function HealthLayout() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('tabs.health')}>
        <Slot />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}