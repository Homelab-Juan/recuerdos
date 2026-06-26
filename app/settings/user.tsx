import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { SettingsScreen } from '@/domains/settings';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function UserSettingsRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('settings.user_title')}>
        <SettingsScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
