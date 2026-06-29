import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { WorkoutsScreen } from '@/domains/workouts';
import { RoutinesScreen } from '@/domains/routines';
import { useRef } from 'react';
import { View } from 'react-native';

export function WorkoutsRoutinesScreen() {
  const workoutGestureRef = useRef(null);

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0} waitFor={[workoutGestureRef]}>
        <SwipeableTabs.Screen title={t('tabs.workouts')}>
          <WorkoutsScreen gestureHandlerRef={workoutGestureRef} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('tabs.routines')}>
          <RoutinesScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>
    </View>
  );
}
