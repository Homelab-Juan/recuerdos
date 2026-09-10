import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { createTabState } from '@/shared/navigation/tabState';
import { WorkoutsScreen } from '@/domains/workouts';
import { RoutinesScreen } from '@/domains/routines';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';

const WORKOUTS_TABS = createTabState({
  slugs: ['workouts', 'routines'],
  defaultSlug: 'workouts',
});

export function WorkoutsRoutinesScreen() {
  const router = useRouter();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const workoutGestureRef = useRef(null);
  const activeSlug = WORKOUTS_TABS.parse(tab);
  const activeIndex = WORKOUTS_TABS.indexOf(activeSlug);
  const pendingSlugRef = useRef<string | null>(null);

  useEffect(() => {
    pendingSlugRef.current = null;
  }, [activeSlug]);

  const handleChangeTab = useCallback((index: number) => {
    const slug = WORKOUTS_TABS.slugAt(index);
    if (slug === activeSlug) {
      pendingSlugRef.current = null;
      return;
    }
    if (pendingSlugRef.current === slug) return;
    pendingSlugRef.current = slug;
    router.push(WORKOUTS_TABS.href('/workouts', slug));
  }, [activeSlug, router]);

  return (
    <View style={{ flex: 1 }}>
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
