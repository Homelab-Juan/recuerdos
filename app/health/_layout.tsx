import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { HealthSectionChips } from '@/domains/health/components/HealthSectionChips';
import { Slot } from 'expo-router';
import { View } from 'react-native';

export default function HealthLayout() {
  return (
    <ProtectedRoute>
      <View style={{ flex: 1 }}>
        <HealthSectionChips />
        <View style={{ flex: 1 }}>
          <RouteErrorBoundary contextLabel={t('tabs.health')}>
            <Slot />
          </RouteErrorBoundary>
        </View>
      </View>
    </ProtectedRoute>
  );
}