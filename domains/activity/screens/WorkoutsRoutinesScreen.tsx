import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { createTabState } from '@/shared/navigation/tabState';
import { useUrlTab } from '@/shared/navigation/useUrlTab';
import { WorkoutsScreen } from '@/domains/workouts';
import { RoutinesScreen } from '@/domains/routines';
import { useRef } from 'react';
import { View } from 'react-native';

const WORKOUTS_TABS = createTabState({
  slugs: ['workouts', 'routines'],
  defaultSlug: 'workouts',
});

export function WorkoutsRoutinesScreen() {
  const workoutGestureRef = useRef(null);
  const { activeIndex, handleChangeTab } = useUrlTab(WORKOUTS_TABS, '/workouts');

  return (
    <View className="flex-1 bg-background">
      <SwipeableTabs activeIndex={activeIndex} onChangeTab={handleChangeTab} waitFor={[workoutGestureRef]}>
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
