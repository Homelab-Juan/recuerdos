import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { WorkoutsScreen } from '@/domains/workouts';
import { t } from '@/i18n';

export default function WorkoutsRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('tabs.workouts')}>
        <WorkoutsScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
