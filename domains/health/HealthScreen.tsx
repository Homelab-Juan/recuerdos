import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { createTabState } from '@/shared/navigation/tabState';
import { useUrlTab } from '@/shared/navigation/useUrlTab';
import { HealthDashboardScreen } from '@/domains/health/HealthDashboardScreen';
import { HealthHistoryScreen } from '@/domains/health/HealthHistoryScreen';
import { HealthSettingsScreen } from '@/domains/health/HealthSettingsScreen';
import { HealthQuickActionsFab } from './components/HealthQuickActionsFab';
import { View } from 'react-native';

const HEALTH_TABS = createTabState({
  slugs: ['summary', 'history', 'settings'],
  defaultSlug: 'summary',
});

export function HealthScreen() {
  const { activeIndex, handleChangeTab } = useUrlTab(HEALTH_TABS, '/health');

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
