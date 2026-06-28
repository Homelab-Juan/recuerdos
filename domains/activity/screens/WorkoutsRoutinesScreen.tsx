import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { WorkoutsScreen } from '@/domains/workouts';
import { RoutinesScreen } from '@/domains/routines';
import { View } from 'react-native';

export function WorkoutsRoutinesScreen() {
  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('tabs.workouts')}>
          <WorkoutsScreen />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('tabs.routines')}>
          <RoutinesScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>
    </View>
  );
}
