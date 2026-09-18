import { SwipeableTabs } from '@/shared/ui/components';
import { TitleM } from '@/shared/ui/components';
import { t } from '@/i18n';
import { createTabState } from '@/shared/navigation/tabState';
import { useUrlTab } from '@/shared/navigation/useUrlTab';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { WorkoutsScreen } from '@/domains/workouts';
import { RoutinesScreen } from '@/domains/routines';
import { Screen } from '@/shared/ui/layout';
import { useRef } from 'react';
import { View } from 'react-native';

const WORKOUTS_TABS = createTabState({
  slugs: ['workouts', 'routines'],
  defaultSlug: 'workouts',
});

export function WorkoutsRoutinesScreen() {
  const workoutGestureRef = useRef(null);
  const { activeIndex, handleChangeTab } = useUrlTab(WORKOUTS_TABS, '/workouts');
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;

  if (!isDesktop) {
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

  return (
    <Screen padded={false}>
      <View className="flex-1 flex-row">
        <View className="flex-1">
          <WorkoutsScreen gestureHandlerRef={workoutGestureRef} />
        </View>
        <View className="border-border bg-background border-l" style={{ width: 380 }}>
          <View className="px-4 pt-4">
            <TitleM style={{ fontSize: 17 }}>{t('tabs.routines')}</TitleM>
          </View>
          <RoutinesScreen />
        </View>
      </View>
    </Screen>
  );
}
