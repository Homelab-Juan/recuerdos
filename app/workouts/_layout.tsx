import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Slot } from 'expo-router';

export default function WorkoutsLayout() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('tabs.workouts')}>
        <Slot />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}