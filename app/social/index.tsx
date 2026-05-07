import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { SocialHubScreen } from '@/domains/social';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function SocialHubRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('social.title')}>
        <SocialHubScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
