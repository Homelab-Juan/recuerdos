import { useHealthDashboard } from '@/domains/health/hooks/useHealthDashboard';
import { t } from '@/i18n';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Body, Button, EmptyState, ScreenSkeleton, ThemedCard, ThemedFrame } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { devHealthLog } from './devLog';
import { HealthDashboardSection } from './components/dashboard/HealthDashboardSection';
import { ActivityIndicator, View } from 'react-native';
import { useEffect, useState } from 'react';

function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  const key = `${domain}.${value}`;
  const label = t(key);
  return label === key ? value : label;
}

type HealthDashboardScreenProps = {
  onChangeTab?: (tab: number) => void;
};

export function HealthDashboardScreen({ onChangeTab }: HealthDashboardScreenProps) {
  // useTheme remainder: ActivityIndicator `color` takes a plain color string, not a className.
  const { colors } = useTheme();
  const router = useRouter();
  const {
    isLoading,
    setup,
    dashboard,
    hasMedicationTracking,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
  } = useHealthDashboard();

  // DA2 (proposal §6.15): narrow viewports start on the mobile summary
  // (weight / steps / next injection) with a "Ver todo" escape; desktop
  // and large-font mode always render the full dashboard.
  const wide = useWideLayout();
  const { singleColumn } = useResponsiveLayout();
  const isSummary = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);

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

  if (isLoading) {
    return <ScreenSkeleton rows={3} />;
  }

  return (
    <>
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
            <View style={{ gap: 12 }}>
              {isSummary && showFull ? (
                <Button
                  label={t('health.view_less')}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => setShowFull(false)}
                />
              ) : null}
              <ThemedFrame>
                <HealthDashboardSection
                  dashboard={dashboard}
                  onPressOpenSettings={navigateToSettings}
                  showInjectionFeatures={hasMedicationTracking}
                  optionLabel={optionLabel}
                  summary={isSummary && !showFull}
                  dailyStepsGoal={setup?.defaultDailyGoalSteps}
                />
              </ThemedFrame>
              {isSummary && !showFull ? (
                <Button
                  label={t('health.view_all')}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => setShowFull(true)}
                />
              ) : null}
            </View>
          ) : null}

          {showDashboardLoading ? (
            <ThemedCard>
              <View className="min-h-32 items-center justify-center gap-3">
                <ActivityIndicator color={colors.primary} />
                <Body color="subtext">{t('common.loading')}</Body>
              </View>
            </ThemedCard>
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
    </>
  );
}
