import { useHealthDashboard } from '@/domains/health/hooks/useHealthDashboard';
import { t } from '@/i18n';
import { Body, Button, EmptyState, ThemedCard, ThemedFrame } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { devHealthLog } from './devLog';
import { EntryEditModal } from './components/editors/EntryEditModal';
import { HealthDashboardSection } from './components/dashboard/HealthDashboardSection';
import { HealthQuickActionsCard } from './components/dashboard/HealthQuickActionsCard';
import { toDayKey } from '@/shared/utils/dateUtils';
import { ActivityIndicator, View } from 'react-native';
import { useEffect } from 'react';
import { INJECTION_SITES } from './constants';

function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  return t(`${domain}.${value}`);
}

type HealthDashboardScreenProps = {
  onChangeTab?: (tab: number) => void;
};

export function HealthDashboardScreen({ onChangeTab }: HealthDashboardScreenProps) {
  const { colors } = useTheme();
  const {
    isLoading,
    dashboard,
    hasMedicationTracking,
    activeCycleDay,
    medications,
    sideEffects,
    activeAction,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
    showEffectsNoCycle,
    showEffectsEditor,
    setActiveAction,
    closeAction,
    handleLogWeight,
    handleLogInjection,
    handleLogEffects,
    handleLogMeasurements,
    handleCreateHealthMeasurement,
  } = useHealthDashboard();

  const navigateToHistory = onChangeTab ? () => onChangeTab(1) : () => {};
  const navigateToSettings = onChangeTab ? () => onChangeTab(2) : () => {};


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
      activeAction,
      showEffectsNoCycle,
      showEffectsEditor,
    });
  }, [showSetup, showDashboardLoading, showDashboardEmpty, dashboard, activeAction, showEffectsNoCycle, showEffectsEditor]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' }}>
        <Body>{t('health.loading')}</Body>
      </View>
    );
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
            <ThemedFrame>
              <HealthDashboardSection
                dashboard={dashboard}
                onPressOpenSettings={navigateToSettings}
                showInjectionFeatures={hasMedicationTracking}
                optionLabel={optionLabel}
                onPressOpenHistory={navigateToHistory}
                quickActions={(
                  <ThemedCard>
                    <HealthQuickActionsCard onSelectAction={setActiveAction} showInjectionActions={hasMedicationTracking} />
                  </ThemedCard>
                )}
              />
            </ThemedFrame>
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

      <Sheet
        visible={showEffectsNoCycle}
        onClose={closeAction}
        mode="single"
        title={t('health.log_side_effects')}
        footerActions={{
          action: {
            label: t('health.log_injection'),
            onPress: () => setActiveAction('injection'),
            variant: 'primary',
          },
        }}
      >
        <SheetSection>
          <Body color="subtext">{t('health.no_active_cycle')}</Body>
        </SheetSection>
      </Sheet>

      <EntryEditModal
        visible={!showSetup && activeAction === 'weight'}
        mode="weight"
        title={t('health.log_weight')}
        initialDayKey={toDayKey(new Date())}
        initialWeight=""
        initialNote=""
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveWeight={(payload) => {
          void handleLogWeight({
            dayKey: payload.dayKey,
            weight: payload.weight,
            ...(payload.note ? { note: payload.note } : {}),
          });
        }}
      />

      <EntryEditModal
        visible={!showSetup && activeAction === 'measurements'}
        mode="measurements"
        title={t('health.log_measurements')}
        initialDayKey={toDayKey(new Date())}
        initialMeasurementValues={{}}
        measurementFields={[]}
        initialNote=""
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveMeasurements={(payload) => {
          void handleLogMeasurements({
            dayKey: payload.dayKey,
            values: payload.values,
            ...(payload.note ? { note: payload.note } : {}),
          });
        }}
      />

      <EntryEditModal
        visible={!showSetup && activeAction === 'blood_pressure'}
        mode="health_measurement"
        title={t('health.log_blood_pressure')}
        healthMeasurementType="blood_pressure"
        initialOccurredAt={Date.now()}
        initialHealthMeasurementValues={{}}
        initialNote=""
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveHealthMeasurement={(payload) => {
          void handleCreateHealthMeasurement(payload);
        }}
      />

      <EntryEditModal
        visible={!showSetup && activeAction === 'glucose'}
        mode="health_measurement"
        title={t('health.log_blood_glucose')}
        healthMeasurementType="glucose"
        initialOccurredAt={Date.now()}
        initialHealthMeasurementValues={{}}
        initialNote=""
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveHealthMeasurement={(payload) => {
          void handleCreateHealthMeasurement(payload);
        }}
      />

      <EntryEditModal
        visible={!showSetup && hasMedicationTracking && activeAction === 'injection'}
        mode="injection"
        title={t('health.log_injection')}
        initialDayKey={toDayKey(new Date())}
        initialMedication={medications[0]}
        initialDoseMg="5"
        initialInjectionSite="stomach"
        availableMedications={medications}
        availableInjectionSites={[...INJECTION_SITES]}
        showMedicationField={false}
        showInjectionSideEffects={false}
        showNoteField={false}
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveInjection={(payload) => {
          void handleLogInjection(payload);
        }}
      />

      <EntryEditModal
        visible={hasMedicationTracking && showEffectsEditor}
        mode="side_effects"
        title={t('health.log_side_effects')}
        initialDayKey={toDayKey(new Date())}
        initialSideEffects={activeCycleDay?.existingEffects ?? []}
        availableSideEffects={sideEffects}
        initialNote={activeCycleDay?.existingNotes ?? ''}
        dateFieldMode="locked"
        lockedDateValue={toDayKey(new Date())}
        onClose={closeAction}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveSideEffects={(payload) => {
          void handleLogEffects(payload.sideEffects, payload.notes ?? '');
        }}
      />
    </>
  );
}
