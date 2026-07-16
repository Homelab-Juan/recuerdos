import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { HealthDashboardScreen } from '@/domains/health/HealthDashboardScreen';
import { HealthHistoryScreen } from '@/domains/health/HealthHistoryScreen';
import { HealthSettingsScreen } from '@/domains/health/HealthSettingsScreen';
import { HealthQuickActionsFab } from './components/HealthQuickActionsFab';
import { View } from 'react-native';
import { useState } from 'react';

export function HealthScreen() {
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0} onChangeTab={setActiveIndex}>
        <SwipeableTabs.Screen title={t('health.summary')}>
          <HealthDashboardScreen onChangeTab={setActiveIndex} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.history_title')}>
          <HealthHistoryScreen onChangeTab={setActiveIndex} />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('health.settings')}>
          <HealthSettingsScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>
      <HealthQuickActionsFab />
    </View>
  );
}
