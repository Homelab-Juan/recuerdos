import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { AiSettingsScreen } from '@/domains/ai/settings';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function AiSettingsRoute() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('ai_settings.title')}>
        <AiSettingsScreen />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
