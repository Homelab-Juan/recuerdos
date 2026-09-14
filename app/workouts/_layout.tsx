import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { t } from '@/i18n';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { WorkoutSectionChips } from '@/domains/workouts/components/WorkoutSectionChips';
import { Slot } from 'expo-router';
import { View } from 'react-native';

export default function WorkoutsLayout() {
  return (
    <ProtectedRoute>
      <View style={{ flex: 1 }}>
        <WorkoutSectionChips />
        <View style={{ flex: 1 }}>
          <RouteErrorBoundary contextLabel={t('tabs.workouts')}>
            <Slot />
          </RouteErrorBoundary>
        </View>
      </View>
    </ProtectedRoute>
  );
}