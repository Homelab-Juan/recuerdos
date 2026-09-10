import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { createTabState } from '@/shared/navigation/tabState';
import { HealthDashboardScreen } from '@/domains/health/HealthDashboardScreen';
import { HealthHistoryScreen } from '@/domains/health/HealthHistoryScreen';
import { HealthSettingsScreen } from '@/domains/health/HealthSettingsScreen';
import { HealthQuickActionsFab } from './components/HealthQuickActionsFab';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

const HEALTH_TABS = createTabState({
  slugs: ['summary', 'history', 'settings'],
  defaultSlug: 'summary',
});

export function HealthScreen() {
  const router = useRouter();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const activeSlug = HEALTH_TABS.parse(tab);
  const activeIndex = HEALTH_TABS.indexOf(activeSlug);
  const pendingSlugRef = useRef<string | null>(null);

  useEffect(() => {
    pendingSlugRef.current = null;
  }, [activeSlug]);

  const handleChangeTab = useCallback((index: number) => {
    const slug = HEALTH_TABS.slugAt(index);
    if (slug === activeSlug) {
      pendingSlugRef.current = null;
      return;
    }
    if (pendingSlugRef.current === slug) return;
    pendingSlugRef.current = slug;
    router.push(HEALTH_TABS.href('/health', slug));
  }, [activeSlug, router]);

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs activeIndex={activeIndex} onChangeTab={handleChangeTab}>
        <SwipeableTabs.Screen title={t('health.summary')}>
          <HealthDashboardScreen onChangeTab={handleChangeTab} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.history_title')}>
          <HealthHistoryScreen onChangeTab={handleChangeTab} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.settings')}>
          <HealthSettingsScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>
      <HealthQuickActionsFab />
    </View>
  );
}
