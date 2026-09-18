import { t } from '@/i18n';
import type { HealthTracker } from '@/lib/types/health';
import { useWideLayout } from '@/shared/hooks';
import { EmptyState, ScreenSkeleton } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import { useHealthHome } from '@/domains/health/hooks/useHealthHome';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { useEffect } from 'react';

import { devHealthLog } from './devLog';
import {
  HealthActivityTimelineCard,
  HealthTrackerChips,
  HealthTrackerList,
} from './components';

function medicationOptionLabel(value?: string): string {
  if (!value) return '—';
  const label = t(`medication.${value}`);
  return label === `medication.${value}` ? value : label;
}

type HealthDashboardScreenProps = {
  onChangeTab?: (tab: number) => void;
};

/**
 * Health home — single `useHealthHome` (plan 01-health.md §2.4):
 * desktop is the enabled-trackers sidebar + today's timeline; mobile is
 * the tracker chip row + the same timeline. Setup empty-state, loading
 * and the quick-action FAB (sibling, not rendered here) are the only
 * chrome.
 */
export function HealthDashboardScreen({ onChangeTab }: HealthDashboardScreenProps) {
  const router = useRouter();
  const wide = useWideLayout();
  const {
    isLoading,
    setup,
    dashboard,
    trackers,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
  } = useHealthHome();

  const navigateToSettings = onChangeTab ? () => onChangeTab(2) : () => router.replace('/health');

  useEffect(() => {
    if (!__DEV__) return;
    devHealthLog('dashboard_mount');
    return () => devHealthLog('dashboard_unmount');
  }, []);

  useEffect(() => {
    if (!__DEV__) return;
    devHealthLog('dashboard_render_branch', {
      showSetup,
      showDashboardLoading,
      showDashboardEmpty,
      showDashboardContent: !showSetup && Boolean(dashboard),
    });
  }, [showSetup, showDashboardLoading, showDashboardEmpty, dashboard]);

  if (isLoading || showDashboardLoading) {
    return <ScreenSkeleton rows={3} />;
  }

  const numberFormat = new Intl.NumberFormat();

  const trackerHint = (tracker: HealthTracker): string => {
    if (!dashboard) return '';
    switch (tracker.type) {
      case 'weight':
        return dashboard.currentWeight !== undefined
          ? `${dashboard.currentWeight.toFixed(1)} ${t('common.unit_kg')}`
          : '';
      case 'steps':
        return dashboard.todaySteps > 0
          ? `${numberFormat.format(dashboard.todaySteps)} ${t('health.steps_unit_label')}`
          : '';
      case 'calories':
        return dashboard.todayCalories > 0
          ? `${numberFormat.format(dashboard.todayCalories)} ${t('health.calories_unit_label')}`
          : '';
      case 'medication':
        if (dashboard.nextInjectionInDays === undefined) return '';
        return t('health.dashboard_next_injection_line', {
          days: dashboard.nextInjectionInDays,
          medication: medicationOptionLabel(dashboard.medication),
        });
      case 'measurement':
        return '';
    }
  };

  const timelineItems = (dashboard?.recentEntries ?? []).map((entry) => ({
    eventId: entry.eventId,
    occurredAt: entry.occurredAt,
    title: t(entry.labelKey),
    summary:
      entry.value !== undefined
        ? `${entry.value}${entry.unitKey ? ` ${t(entry.unitKey)}` : ''}`
        : '',
  }));

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']} padded={false} contentClassName="px-4 pt-4 pb-7">
      <Stack space={16}>
        {showSetup ? (
          <EmptyState
            title={t('health.dashboard_empty_title')}
            description={t('health.dashboard_empty_description')}
            actionLabel={t('health.settings')}
            onAction={navigateToSettings}
          />
        ) : null}

        {!showSetup && dashboard ? (
          wide ? (
            <View className="flex-row items-start gap-4">
              <View style={{ width: 240, flexShrink: 0 }}>
                <HealthTrackerList trackers={trackers} hintFor={trackerHint} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <HealthActivityTimelineCard items={timelineItems} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <HealthTrackerChips trackers={trackers} />
              <HealthActivityTimelineCard items={timelineItems} />
            </View>
          )
        ) : null}

        {showDashboardEmpty ? (
          <EmptyState
            title={t('health.dashboard_empty_title')}
            description={t('health.dashboard_empty_description')}
            actionLabel={t('health.edit_setup')}
            onAction={navigateToSettings}
          />
        ) : null}
      </Stack>
    </Screen>
  );
}
