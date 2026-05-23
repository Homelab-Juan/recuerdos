import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Slot } from 'expo-router';

export default function SocialLayout() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('social.title')}>
        <Slot />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}