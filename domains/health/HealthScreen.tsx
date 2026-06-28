import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { HealthDashboardScreen } from '@/domains/health/HealthDashboardScreen';
import { HealthHistoryScreen } from '@/domains/health/HealthHistoryScreen';
import { HealthSettingsScreen } from '@/domains/health/HealthSettingsScreen';
import { View } from 'react-native';

export function HealthScreen() {
  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('health.summary')}>
          <HealthDashboardScreen onChangeTab={() => {}} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.history_title')}>
          <HealthHistoryScreen onChangeTab={() => {}} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.settings')}>
          <HealthSettingsScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>
    </View>
  );
}
