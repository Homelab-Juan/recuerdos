import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { toDayKey } from '@/utils/dateUtils';
import { useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native';
import { Body, Card, EmptyState } from '../../ui/components';
import { Stack } from '../../ui/layout';
import { useTheme } from '../../ui/theme';
import { OrnateFrame } from '../../ui/victorian';
import { HealthHistoryTabs } from './components/history/HealthHistoryTabs';
import { HistoryList } from './components/history/HistoryList';
import { InjectionCycleCard } from './components/history/InjectionCycleCard';
import { devHealthLog } from './devLog';
import { EntryEditModal } from './editors/EntryEditModal';
import { InjectionDayEditor } from './editors/InjectionDayEditor';
import { useHealthTimeline } from './hooks/useHealthTimeline';
import { useInjectionCycle } from './hooks/useInjectionCycle';
import type { HealthHistoryTab } from './types/health.types';

const DEFAULT_SIDE_EFFECTS = ['nausea', 'fatigue', 'headache', 'constipation', 'diarrhea', 'bloating', 'none'] as const;
const DEFAULT_MEDICATIONS = ['mounjaro', 'ozempic', 'wegovy', 'zepbound', 'semaglutide', 'tirzepatide', 'none'] as const;
const INJECTION_SITES = ['stomach', 'arm', 'thigh', 'other'] as const;
const DEFAULT_MEASUREMENT_FIELDS = ['body_fat', 'waist', 'hips', 'chest', 'arms', 'thighs', 'calves', 'neck'] as const;

function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  return t(`${domain}.${value}`);
}

function formatDate(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  const timePart = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${datePart} - ${timePart}`;
}

function measurementCountLabel(count: number): string {
  return `${count} ${count === 1 ? t('health.history_measurement_count_one') : t('health.history_measurement_count_other')}`;
}

function healthMeasurementTypeLabel(type: 'blood_pressure' | 'glucose'): string {
  return type === 'blood_pressure' ? t('health.measurement_type_blood_pressure') : t('health.measurement_type_glucose');
}

function formatHealthMeasurementValue(entry: { type: 'blood_pressure' | 'glucose'; values: Record<string, number | undefined>; unit: string }): string {
  if (entry.type === 'blood_pressure') {
    return `${entry.values.systolic ?? '--'}/${entry.values.diastolic ?? '--'} ${entry.unit}`;
  }
  return `${entry.values.glucose ?? '--'} ${entry.unit}`;
}

export function HealthHistoryScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const todayKey = toDayKey(new Date());
  const setup = useCachedQuery(api.health.getSetupState, {});
  const refData = useCachedQuery(api.health.getReferenceData, {});

  const [activeTab, setActiveTab] = React.useState<HealthHistoryTab>('weights');
  const [editingWeight, setEditingWeight] = React.useState<null | { id: Id<'trackerEvents'>; dayKey: string; weight: string; note: string }>(null);
  const [editingMeasurements, setEditingMeasurements] = React.useState<null | { id: Id<'trackerEvents'>; dayKey: string; values: Record<string, string>; note: string; fields: string[] }>(null);
  const [editingHealthMeasurement, setEditingHealthMeasurement] = React.useState<null | { id: Id<'trackerEvents'>; type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, string>; note: string }>(null);
  const [editingInjection, setEditingInjection] = React.useState<null | { id: Id<'trackerEvents'>; dayKey: string; medication: string; doseMg: string; site: string }>(null);
  const [editingCycle, setEditingCycle] = React.useState<{ injectionEventId: Id<'trackerEvents'>; cycleDay: number } | null>(null);
  const hasMedicationTracking = setup?.medication !== 'none';

  const { weightHistory, measurementHistory, healthMeasurementHistory, injectionCycles } = useHealthTimeline(
    Boolean(setup?.isConfigured),
    todayKey,
    140,
    hasMedicationTracking,
  );
  const { selectedCycleDay, selectedCycle } = useInjectionCycle(editingCycle);

  const updateWeightEntry = useConvexMutation(api.health.updateWeightEntry);
  const updateMeasurementEntry = useConvexMutation(api.health.updateMeasurementEntry);
  const updateHealthMeasurement = useConvexMutation(api.health.updateHealthMeasurement);
  const updateInjectionEntry = useConvexMutation(api.health.updateInjectionEntry);
  const updateSideEffectsEntry = useConvexMutation(api.health.updateSideEffectsEntry);
  const updateEntryDayKey = useConvexMutation(api.health.updateEntryDayKey);
  const deleteHistoryEntry = useConvexMutation(api.health.deleteHistoryEntry);
  const deleteHealthMeasurement = useConvexMutation(api.health.deleteHealthMeasurement);
  const logInjectionDayEffects = useConvexMutation(api.health.logInjectionDayEffects);
  const deleteInjectionDayEffects = useConvexMutation(api.health.deleteInjectionDayEffects);
  const migrateLegacySideEffects = useConvexMutation(api.health.migrateLegacySideEffectsToCycleChildren);
  const migrateLegacyHealthMeasurements = useConvexMutation(api.health.migrateLegacyHealthMeasurements);
  const hasRunCleanupRef = React.useRef(false);
  const hasRunMeasurementMigrationRef = React.useRef(false);

  const sideEffectOptions = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const medicationOptions = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const measurementOptions = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];

  const tabLabels = {
    weights: t('health.history_tab_weights'),
    measurements: t('health.history_tab_measurements'),
    constants: t('health.history_tab_constants'),
    injections: t('health.history_tab_injections'),
  } as const;
  const visibleTabs: HealthHistoryTab[] = hasMedicationTracking
    ? ['weights', 'measurements', 'constants', 'injections']
    : ['weights', 'measurements', 'constants'];

  React.useEffect(() => {
    if (!hasMedicationTracking && activeTab === 'injections') {
      setActiveTab('weights');
    }
  }, [hasMedicationTracking, activeTab]);

  React.useEffect(() => {
    devHealthLog('history_mount', { dayKey: todayKey });
    return () => devHealthLog('history_unmount', { dayKey: todayKey });
  }, [todayKey]);

  React.useEffect(() => {
    devHealthLog('history_query_state', {
      setupState: setup === undefined ? 'loading' : setup === null ? 'null' : 'ready',
      isConfigured: setup?.isConfigured,
      refDataState: refData === undefined ? 'loading' : refData === null ? 'null' : 'ready',
      weightsState: weightHistory === undefined ? 'loading' : 'ready',
      measurementsState: measurementHistory === undefined ? 'loading' : 'ready',
      constantsState: healthMeasurementHistory === undefined ? 'loading' : 'ready',
      injectionsState: injectionCycles === undefined ? 'loading' : 'ready',
      activeTab,
    });
  }, [setup, refData, weightHistory, measurementHistory, healthMeasurementHistory, injectionCycles, activeTab]);

  React.useEffect(() => {
    if (!setup?.isConfigured || hasRunCleanupRef.current) return;
    hasRunCleanupRef.current = true;
    void migrateLegacySideEffects({ limit: 600 });
  }, [migrateLegacySideEffects, setup?.isConfigured]);

  React.useEffect(() => {
    if (!setup?.isConfigured || hasRunMeasurementMigrationRef.current) return;
    hasRunMeasurementMigrationRef.current = true;
    void migrateLegacyHealthMeasurements({ limit: 600 });
  }, [migrateLegacyHealthMeasurements, setup?.isConfigured]);

  const onConfirmDelete = React.useCallback((onConfirm: () => void) => {
    Alert.alert(t('health.history_delete_title'), t('health.history_delete_confirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: onConfirm },
    ]);
  }, []);

  const openWeightEditor = (id: string) => {
    const item = (weightHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    setEditingWeight({ id: item.eventId, dayKey: item.dayKey, weight: String(item.weight), note: item.note ?? '' });
  };

  const openMeasurementsEditor = (id: string) => {
    const item = (measurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    const values = Object.fromEntries(Object.entries(item.values).map(([key, value]) => [key, String(value)]));
    const fields = Array.from(new Set([...(setup?.measurementFields ?? []), ...Object.keys(item.values)]));
    setEditingMeasurements({ id: item.eventId, dayKey: item.dayKey, values, note: item.note ?? '', fields });
  };

  const openHealthMeasurementEditor = (id: string) => {
    const item = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    const values = Object.fromEntries(Object.entries(item.values).map(([key, value]) => [key, String(value ?? '')]));
    setEditingHealthMeasurement({ id: item.eventId, type: item.type, occurredAt: item.occurredAt, values, note: item.note ?? '' });
  };

  if (!setup) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' }}>
        <Body>{t('health.loading')}</Body>
      </View>
    );
  }

  if (!setup.isConfigured) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', paddingHorizontal: 16 }}>
        <EmptyState
          title={t('health.history_requires_setup')}
          actionLabel={t('tabs.health')}
          onAction={() => router.replace('/health')}
        />
      </View>
    );
  }

  const weightRows = (weightHistory ?? []).map((entry) => ({ id: String(entry.eventId), title: formatDate(entry.dayKey), subtitle: entry.note, valueText: `${entry.weight} ${t('common.unit_kg')}` }));
  const measurementRows = (measurementHistory ?? []).map((entry) => ({
    id: String(entry.eventId),
    title: formatDate(entry.dayKey),
    subtitle: entry.note,
    valueText: measurementCountLabel(Object.keys(entry.values).length),
    detailsText: Object.entries(entry.values).map(([field, value]) => `${optionLabel('measurements', field)}: ${value}`).join(' · '),
  }));
  const healthMeasurementRows = (healthMeasurementHistory ?? []).map((entry) => ({
    id: String(entry.eventId),
    title: formatDateTime(entry.occurredAt),
    subtitle: [healthMeasurementTypeLabel(entry.type), entry.note].filter(Boolean).join(' · '),
    valueText: formatHealthMeasurementValue(entry),
  }));

  const renderTabContent = () => {
    const isLoadingWeights = activeTab === 'weights' && weightHistory === undefined;
    const isLoadingMeasurements = activeTab === 'measurements' && measurementHistory === undefined;
    const isLoadingConstants = activeTab === 'constants' && healthMeasurementHistory === undefined;
    const isLoadingInjections = activeTab === 'injections' && injectionCycles === undefined;

    if (isLoadingWeights || isLoadingMeasurements || isLoadingConstants || isLoadingInjections) {
      return (
        <Card>
          <View className="min-h-28 items-center justify-center gap-3">
            <ActivityIndicator color={colors.primary} />
            <Body color="subtext">{t('common.loading')}</Body>
          </View>
        </Card>
      );
    }

    if (activeTab === 'weights') {
      return (
        <HistoryList
          items={weightRows}
          emptyText={t('health.history_empty_weights')}
          onPressItem={openWeightEditor}
          onPressEdit={openWeightEditor}
          onPressDelete={(id) => onConfirmDelete(() => {
            const item = (weightHistory ?? []).find((entry) => String(entry.eventId) === id);
            if (!item) return;
            void deleteHistoryEntry({ eventId: item.eventId });
          })}
          editLabel={t('common.edit')}
          deleteLabel={t('common.delete')}
        />
      );
    }

    if (activeTab === 'measurements') {
      return (
        <HistoryList
          items={measurementRows}
          emptyText={t('health.history_empty_measurements')}
          onPressItem={openMeasurementsEditor}
          onPressEdit={openMeasurementsEditor}
          onPressDelete={(id) => onConfirmDelete(() => {
            const item = (measurementHistory ?? []).find((entry) => String(entry.eventId) === id);
            if (!item) return;
            void deleteHistoryEntry({ eventId: item.eventId });
          })}
          editLabel={t('common.edit')}
          deleteLabel={t('common.delete')}
        />
      );
    }

    if (activeTab === 'constants') {
      return (
        <HistoryList
          items={healthMeasurementRows}
          emptyText={t('health.history_empty_constants')}
          onPressItem={openHealthMeasurementEditor}
          onPressEdit={openHealthMeasurementEditor}
          onPressDelete={(id) => onConfirmDelete(() => {
            const item = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === id);
            if (!item) return;
            void deleteHealthMeasurement({ eventId: item.eventId });
          })}
          editLabel={t('common.edit')}
          deleteLabel={t('common.delete')}
        />
      );
    }

    return (
      <Stack space={12}>
        {(injectionCycles ?? []).length === 0 ? (
          <EmptyState title={t('health.history_empty_injections')} />
        ) : (
          (injectionCycles ?? []).map((cycle) => (
            <InjectionCycleCard
              key={String(cycle.injection._id)}
              cycle={{ ...cycle, injection: { ...cycle.injection, _id: String(cycle.injection._id) } }}
              optionLabel={optionLabel}
              onPressDay={(injectionEventId, cycleDay) => setEditingCycle({ injectionEventId: injectionEventId as Id<'trackerEvents'>, cycleDay })}
              selectedCycleDay={selectedCycleDay?.cycleDay ?? null}
              isActiveCycle={Boolean(selectedCycle && String(selectedCycle.injection._id) === String(cycle.injection._id))}
              isTodayCycle={String(cycle.injection.dayKey) === String(todayKey)}
              onPressDeleteCycle={(injectionEventId) => onConfirmDelete(() => {
                void deleteHistoryEntry({ eventId: injectionEventId as Id<'trackerEvents'> });
              })}
              onPressEditCycle={(injectionEventId) => {
                const selected = (injectionCycles ?? []).find((item) => String(item.injection._id) === injectionEventId);
                if (!selected) return;
                setEditingInjection({ id: selected.injection._id, dayKey: selected.injection.dayKey, medication: selected.injection.medication, doseMg: String(selected.injection.doseMg), site: selected.injection.site });
              }}
            />
          ))
        )}
      </Stack>
    );
  };

  return (
    <>
      <View style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ScrollView
          style={{ flex: 1, backgroundColor: 'transparent' }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        >
          <View>
            <OrnateFrame>
              <Stack space={16}>
                <HealthHistoryTabs activeTab={activeTab} onSelectTab={setActiveTab} labels={tabLabels} tabs={visibleTabs} />
                {renderTabContent()}
              </Stack>
            </OrnateFrame>
          </View>
        </ScrollView>
      </View>

      <EntryEditModal
        visible={editingWeight !== null}
        mode="weight"
        title={t('health.history_edit_weight')}
        initialDayKey={editingWeight?.dayKey}
        initialWeight={editingWeight?.weight}
        initialNote={editingWeight?.note}
        onClose={() => setEditingWeight(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveWeight={(payload) => {
          if (!editingWeight) return;
          void (async () => {
            if (payload.dayKey !== editingWeight.dayKey) {
              await updateEntryDayKey({ eventId: editingWeight.id, dayKey: payload.dayKey });
            }
            await updateWeightEntry({ eventId: editingWeight.id, weight: payload.weight, ...(payload.note ? { note: payload.note } : {}) });
          })();
          setEditingWeight(null);
        }}
      />

      <EntryEditModal
        visible={editingMeasurements !== null}
        mode="measurements"
        title={t('health.history_edit_measurements')}
        initialDayKey={editingMeasurements?.dayKey}
        initialMeasurementValues={editingMeasurements?.values}
        measurementFields={editingMeasurements?.fields ?? [...measurementOptions]}
        initialNote={editingMeasurements?.note}
        onClose={() => setEditingMeasurements(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveMeasurements={(payload) => {
          if (!editingMeasurements) return;
          void (async () => {
            if (payload.dayKey !== editingMeasurements.dayKey) {
              await updateEntryDayKey({ eventId: editingMeasurements.id, dayKey: payload.dayKey });
            }
            await updateMeasurementEntry({ eventId: editingMeasurements.id, data: payload.values, ...(payload.note ? { note: payload.note } : {}) });
          })();
          setEditingMeasurements(null);
        }}
      />

      <EntryEditModal
        visible={editingHealthMeasurement !== null}
        mode="health_measurement"
        title={t('health.history_edit_constant')}
        healthMeasurementType={editingHealthMeasurement?.type}
        initialOccurredAt={editingHealthMeasurement?.occurredAt}
        initialHealthMeasurementValues={editingHealthMeasurement?.values}
        initialNote={editingHealthMeasurement?.note}
        onClose={() => setEditingHealthMeasurement(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveHealthMeasurement={(payload) => {
          if (!editingHealthMeasurement) return;
          void updateHealthMeasurement({ eventId: editingHealthMeasurement.id, type: payload.type, occurredAt: payload.occurredAt, values: payload.values, ...(payload.note ? { note: payload.note } : {}) });
          setEditingHealthMeasurement(null);
        }}
      />

      <EntryEditModal
        visible={editingInjection !== null}
        mode="injection"
        title={t('health.history_edit_injection')}
        initialDayKey={editingInjection?.dayKey}
        initialMedication={editingInjection?.medication}
        initialDoseMg={editingInjection?.doseMg}
        initialInjectionSite={editingInjection?.site}
        availableMedications={medicationOptions}
        availableInjectionSites={[...INJECTION_SITES]}
        showMedicationField={false}
        showInjectionSideEffects={false}
        showNoteField={false}
        onClose={() => setEditingInjection(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveInjection={(payload) => {
          if (!editingInjection) return;
          void (async () => {
            if (payload.dayKey !== editingInjection.dayKey) {
              await updateEntryDayKey({ eventId: editingInjection.id, dayKey: payload.dayKey });
            }
            await updateInjectionEntry({ eventId: editingInjection.id, medication: payload.medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none', doseMg: payload.doseMg, site: payload.site });
          })();
          setEditingInjection(null);
        }}
      />

      <InjectionDayEditor
        visible={editingCycle !== null}
        cycleDay={editingCycle?.cycleDay ?? 1}
        sideEffects={sideEffectOptions}
        initialDayKey={selectedCycleDay?.dayKey ?? ''}
        initialEffects={selectedCycleDay?.effects ?? []}
        initialNotes={selectedCycleDay?.notes ?? ''}
        hasExistingEntry={Boolean(selectedCycleDay?.eventId)}
        onClose={() => setEditingCycle(null)}
        onSave={(payload) => {
          if (!editingCycle || !selectedCycleDay) return;
          const existingEventId = selectedCycleDay.eventId;
          if (existingEventId) {
            void (async () => {
              if (payload.dayKey !== selectedCycleDay.dayKey) {
                await updateEntryDayKey({ eventId: existingEventId, dayKey: payload.dayKey });
              }
              await updateSideEffectsEntry({ eventId: existingEventId, sideEffects: payload.sideEffects, ...(payload.notes ? { notes: payload.notes } : {}) });
            })();
          } else {
            void logInjectionDayEffects({ injectionEventId: editingCycle.injectionEventId, dayKey: selectedCycleDay.dayKey, cycleDay: editingCycle.cycleDay, sideEffects: payload.sideEffects, ...(payload.notes ? { notes: payload.notes } : {}) });
          }
          setEditingCycle(null);
        }}
        onDelete={() => {
          if (!editingCycle) return;
          onConfirmDelete(() => {
            void deleteInjectionDayEffects({ injectionEventId: editingCycle.injectionEventId, cycleDay: editingCycle.cycleDay });
            setEditingCycle(null);
          });
        }}
        optionLabel={(domain, value) => optionLabel(domain, value)}
      />
    </>
  );
}
