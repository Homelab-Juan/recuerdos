import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository } from '@/lib/repositories';
import { t } from '@/i18n';
import { eventRepository } from '@/lib/repositories';
import { type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Body, Card, EmptyState, useSwipeableTab } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { HealthHistoryTabs } from './components/history/HealthHistoryTabs';
import {
  HistoryList,
  buildHealthMeasurementHistoryItems,
  buildMeasurementHistoryItems,
  buildWeightHistoryItems,
} from './components/history/HistoryList';
import { InjectionCycleCard } from './components/history/InjectionCycleCard';
import { devHealthLog } from './devLog';
import { EntryEditModal } from './components/editors/EntryEditModal';
import { InjectionDayEditor } from './components/editors/InjectionDayEditor';
import { useHealthTimeline } from './hooks/useHealthTimeline';
import { useInjectionCycle } from './hooks/useInjectionCycle';
import type { HealthHistoryTab } from './types/health.types';
import { DEFAULT_SIDE_EFFECTS, DEFAULT_MEDICATIONS, DEFAULT_MEASUREMENT_FIELDS, INJECTION_SITES } from './constants/healthDefaults';
import { measurementCountLabel } from './healthFormatting';

type LocalHistorySetup = {
  isConfigured: boolean;
  medication: string;
  measurementFields: string[];
};

type HealthHistoryScreenProps = {
  onChangeTab?: (tab: number) => void;
};

export function HealthHistoryScreen({ onChangeTab }: HealthHistoryScreenProps) {
  const router = useRouter();
  const userId = useCurrentUserId();
  const todayKey = toDayKey(new Date());
  const { refreshKey } = useSwipeableTab();
  // Local setup — matches configuration/dashboard (SQLite), not Convex cloud state.
  const [setup, setSetup] = React.useState<LocalHistorySetup | undefined>(undefined);

  React.useEffect(() => {
    if (!userId) {
      setSetup(undefined);
      return;
    }
    let cancelled = false;
    void trackerRepository.list(userId, { enabled: true }).then((trackers) => {
      if (cancelled) return;
      const weightTracker = trackers.find((tracker) => tracker.type === 'weight');
      const medicationTracker = trackers.find((tracker) => tracker.type === 'medication');
      const measurementTracker = trackers.find((tracker) => tracker.type === 'measurement');
      const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
      const measurementConfig = (measurementTracker?.config ?? {}) as Record<string, unknown>;
      const selectedFieldsRaw = Array.isArray(measurementConfig.fields)
        ? measurementConfig.fields
        : [];
      setSetup({
        isConfigured: Boolean(weightTracker),
        medication:
          typeof medicationConfig.selectedMedication === 'string'
            ? medicationConfig.selectedMedication
            : 'none',
        measurementFields: selectedFieldsRaw.filter(
          (item): item is string => typeof item === 'string',
        ),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  const [activeTab, setActiveTab] = React.useState<HealthHistoryTab>('weights');
  const [editingWeight, setEditingWeight] = React.useState<null | { id: Id<'health_events'>; dayKey: string; weight: string; note: string }>(null);
  const [editingMeasurements, setEditingMeasurements] = React.useState<null | { id: Id<'health_events'>; dayKey: string; values: Record<string, string>; note: string; fields: string[] }>(null);
  const [editingHealthMeasurement, setEditingHealthMeasurement] = React.useState<null | { id: Id<'health_events'>; type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, string>; note: string }>(null);
  const [editingInjection, setEditingInjection] = React.useState<null | { id: Id<'health_events'>; dayKey: string; medication: string; doseMg: string; site: string }>(null);
  const [editingCycle, setEditingCycle] = React.useState<{ injectionEventId: Id<'health_events'>; cycleDay: number } | null>(null);
  const [localRefresh, setLocalRefresh] = React.useState(0);
  const refresh = React.useCallback(() => setLocalRefresh((prev) => prev + 1), []);
  const hasMedicationTracking = setup?.medication !== 'none';

  const { weightHistory, measurementHistory, healthMeasurementHistory, injectionCycles } = useHealthTimeline(
    Boolean(setup?.isConfigured),
    todayKey,
    140,
    hasMedicationTracking,
    localRefresh,
  );
  const { selectedCycleDay, selectedCycle } = useInjectionCycle(editingCycle);

  const sideEffectOptions = DEFAULT_SIDE_EFFECTS as readonly string[];
  const medicationOptions = DEFAULT_MEDICATIONS as readonly string[];
  const measurementOptions = DEFAULT_MEASUREMENT_FIELDS as readonly string[];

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
    if (!__DEV__) return;
    devHealthLog('history_mount');
    return () => devHealthLog('history_unmount');
  }, []);

  React.useEffect(() => {
    if (!__DEV__) return;
    devHealthLog('history_query_state', {
      setupState: setup === undefined ? 'loading' : setup === null ? 'null' : 'ready',
      isConfigured: setup?.isConfigured,
      refDataState: 'ready',
      weightsState: weightHistory === undefined ? 'loading' : 'ready',
      measurementsState: measurementHistory === undefined ? 'loading' : 'ready',
      constantsState: healthMeasurementHistory === undefined ? 'loading' : 'ready',
      injectionsState: injectionCycles === undefined ? 'loading' : 'ready',
      activeTab,
    });
  }, [setup, weightHistory, measurementHistory, healthMeasurementHistory, injectionCycles, activeTab]);

  const onConfirmDelete = React.useCallback((onConfirm: () => void) => {
    Alert.alert(t('health.history_delete_title'), t('health.history_delete_confirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: onConfirm },
    ]);
  }, []);

  const openWeightEditor = (id: string) => {
    const item = (weightHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    setEditingWeight({ id: item.eventId as Id<'health_events'>, dayKey: item.dayKey, weight: String(item.weight), note: item.note ?? '' });
  };

  const openMeasurementsEditor = (id: string) => {
    const item = (measurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    const values = Object.fromEntries(Object.entries(item.values).map(([key, value]) => [key, String(value)]));
    const fields = Array.from(new Set([...(setup?.measurementFields ?? []), ...Object.keys(item.values)]));
    setEditingMeasurements({ id: item.eventId as Id<'health_events'>, dayKey: item.dayKey, values, note: item.note ?? '', fields });
  };

  const openHealthMeasurementEditor = (id: string) => {
    const item = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    const values = Object.fromEntries(Object.entries(item.values).map(([key, value]) => [key, String(value ?? '')]));
    setEditingHealthMeasurement({ id: item.eventId as Id<'health_events'>, type: item.type, occurredAt: item.occurredAt, values, note: item.note ?? '' });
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
          onAction={() => onChangeTab ? onChangeTab(0) : router.replace('/health')}
        />
      </View>
    );
  }

  const weightRows = buildWeightHistoryItems(weightHistory as any, t('common.unit_kg'));
  const measurementRows = buildMeasurementHistoryItems(measurementHistory as any, (n) => measurementCountLabel(n));
  const healthMeasurementRows = buildHealthMeasurementHistoryItems(healthMeasurementHistory as any);

  const renderTabContent = () => {
    const isLoadingWeights = activeTab === 'weights' && weightHistory === undefined;
    const isLoadingMeasurements = activeTab === 'measurements' && measurementHistory === undefined;
    const isLoadingConstants = activeTab === 'constants' && healthMeasurementHistory === undefined;
    const isLoadingInjections = activeTab === 'injections' && injectionCycles === undefined;

    if (isLoadingWeights || isLoadingMeasurements || isLoadingConstants || isLoadingInjections) {
      return (
        <Card>
          <View className="min-h-28 items-center justify-center gap-3">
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
            void (async () => {
              await eventRepository.delete(item.eventId as Id<'health_events'>);
              refresh();
            })();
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
            void (async () => {
              await eventRepository.delete(item.eventId as Id<'health_events'>);
              refresh();
            })();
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
            void (async () => {
              await eventRepository.delete(item.eventId as Id<'health_events'>);
              refresh();
            })();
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
              onPressDay={(injectionEventId, cycleDay) => setEditingCycle({ injectionEventId: injectionEventId as Id<'health_events'>, cycleDay })}
              selectedCycleDay={selectedCycleDay?.cycleDay ?? null}
              isActiveCycle={Boolean(selectedCycle && String(selectedCycle.injection._id) === String(cycle.injection._id))}
              isTodayCycle={String(cycle.injection.dayKey) === String(todayKey)}
              onPressDeleteCycle={(injectionEventId) => onConfirmDelete(() => {
                void (async () => {
                  if (!userId) return;
                  const children = await eventRepository.listByParent(userId, injectionEventId as Id<'health_events'>);
                  for (const child of children) {
                    await eventRepository.delete(child.id);
                  }
                  await eventRepository.delete(injectionEventId as Id<'health_events'>);
                  refresh();
                })();
              })}
              onPressEditCycle={(injectionEventId) => {
                const selected = (injectionCycles ?? []).find((item) => String(item.injection._id) === injectionEventId);
                if (!selected) return;
                setEditingInjection({ id: selected.injection._id as Id<'health_events'>, dayKey: selected.injection.dayKey, medication: selected.injection.medication, doseMg: String(selected.injection.doseMg), site: selected.injection.site });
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
          <View style={{ gap: 12 }}>
            <HealthHistoryTabs activeTab={activeTab} onSelectTab={setActiveTab} labels={tabLabels} tabs={visibleTabs} />
            {renderTabContent()}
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
            const note = payload.note?.trim() || undefined;
            if (payload.dayKey !== editingWeight.dayKey) {
              const occurredAt = new Date(payload.dayKey).getTime();
              await eventRepository.update(editingWeight.id, { dayKey: payload.dayKey, occurredAt });
            }
            await eventRepository.update(editingWeight.id, {
              data: { entryType: 'weight', weight: payload.weight, ...(note ? { note } : {}) },
            });
            refresh();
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
            const note = payload.note?.trim() || undefined;
            if (payload.dayKey !== editingMeasurements.dayKey) {
              const occurredAt = new Date(payload.dayKey).getTime();
              await eventRepository.update(editingMeasurements.id, { dayKey: payload.dayKey, occurredAt });
            }
            await eventRepository.update(editingMeasurements.id, {
              data: { entryType: 'measurements', ...payload.values, ...(note ? { note } : {}) },
            });
            refresh();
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
          void (async () => {
            const note = payload.note?.trim() || undefined;
            const dayKey = toDayKey(new Date(payload.occurredAt));
            await eventRepository.update(editingHealthMeasurement.id, {
              dayKey,
              occurredAt: payload.occurredAt,
              data: {
                entryType: 'health',
                subType: 'measurement',
                payload: { type: payload.type, values: payload.values, ...(note ? { note } : {}) },
              },
            });
            refresh();
          })();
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
              const occurredAt = new Date(payload.dayKey).getTime();
              await eventRepository.update(editingInjection.id, { dayKey: payload.dayKey, occurredAt });
            }
            const existing = await eventRepository.getById(editingInjection.id);
            const cycleLength = existing?.cycleLength ?? 28;
            await eventRepository.update(editingInjection.id, {
              data: {
                entryType: 'health',
                subType: 'injection',
                payload: {
                  medication: payload.medication,
                  doseMg: payload.doseMg,
                  site: payload.site,
                  cycleLength,
                },
              },
            });
            refresh();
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
              const notes = payload.notes?.trim() || undefined;
              if (payload.dayKey !== selectedCycleDay.dayKey) {
                const occurredAt = new Date(payload.dayKey).getTime();
                await eventRepository.update(existingEventId, { dayKey: payload.dayKey, occurredAt });
              }
              await eventRepository.update(existingEventId, {
                data: {
                  entryType: 'health',
                  subType: 'injection_day_effects',
                  payload: { sideEffects: payload.sideEffects, ...(notes ? { notes } : {}) },
                },
              });
              refresh();
            })();
          } else {
            void (async () => {
              const injection = await eventRepository.getById(editingCycle.injectionEventId);
              if (!injection) return;
              const notes = payload.notes?.trim() || undefined;
              await eventRepository.create({
                userId: injection.userId,
                trackerId: injection.trackerId,
                trackerType: 'medication',
                occurredAt: new Date(payload.dayKey).getTime(),
                dayKey: payload.dayKey,
                parentEventId: editingCycle.injectionEventId,
                cycleDay: editingCycle.cycleDay,
                cycleLength: injection.cycleLength ?? 28,
                data: {
                  entryType: 'health',
                  subType: 'injection_day_effects',
                  payload: { sideEffects: payload.sideEffects, ...(notes ? { notes } : {}) },
                },
                source: 'manual',
              });
              refresh();
            })();
          }
          setEditingCycle(null);
        }}
        onDelete={() => {
          if (!editingCycle) return;
          onConfirmDelete(() => {
            void (async () => {
              if (!userId) return;
              const children = await eventRepository.listByParent(userId, editingCycle.injectionEventId);
              const child = children.find((c) => c.cycleDay === editingCycle.cycleDay);
              if (child) {
                await eventRepository.delete(child.id);
                refresh();
              }
              setEditingCycle(null);
            })();
          });
        }}
        optionLabel={(domain, value) => optionLabel(domain, value)}
      />
    </>
  );
}

function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  return t(`${domain}.${value}`);
}
