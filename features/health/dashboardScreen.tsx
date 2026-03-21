import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { toDayKey } from '@/utils/dateUtils';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, View } from 'react-native';
import { Body, Button, Card, EmptyState, Modal } from '../../ui/components';
import { Stack } from '../../ui/layout';
import { useTheme } from '../../ui/theme';
import { HealthDashboardSection } from './components/dashboard/HealthDashboardSection';
import { HealthQuickActionsCard } from './components/dashboard/HealthQuickActionsCard';
import { HealthSetupCard } from './components/setup/HealthSetupCard';
import { devHealthLog } from './devLog';
import { EntryEditModal } from './editors/EntryEditModal';
import { useHealthTimeline } from './hooks/useHealthTimeline';
import type { HealthQuickAction } from './types/health.types';

const DEFAULT_MEDICATIONS = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
  'none',
] as const;

const DEFAULT_SIDE_EFFECTS = [
  'nausea',
  'fatigue',
  'headache',
  'constipation',
  'diarrhea',
  'bloating',
  'none',
] as const;

const DEFAULT_MEASUREMENT_FIELDS = [
  'body_fat',
  'waist',
  'hips',
  'chest',
  'arms',
  'thighs',
  'calves',
  'neck',
] as const;

const INJECTION_SITES = ['stomach', 'arm', 'thigh', 'other'] as const;

function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  return t(`${domain}.${value}`);
}

function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, '.'));
}

function formatDateTime(ts: number): string {
  const value = new Date(ts);
  if (Number.isNaN(value.getTime())) return '';
  return value.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HealthDashboardScreen() {
  const { colors } = useTheme();
  const todayKey = toDayKey(new Date());
  const setup = useCachedQuery(api.health.getSetupState, {});
  const dashboard = useCachedQuery(
    api.health.getDashboard,
    setup?.isConfigured ? { dayKey: todayKey, historyDays: 365 } : 'skip',
  );
  const refData = useCachedQuery(api.health.getReferenceData, {});

  const saveSetup = useConvexMutation(api.health.saveSetup);
  const logWeight = useConvexMutation(api.health.logWeight);
  const logInjection = useConvexMutation(api.health.logInjection);
  const logInjectionDayEffects = useConvexMutation(api.health.logInjectionDayEffects);
  const logMeasurements = useConvexMutation(api.health.logMeasurements);
  const createHealthMeasurement = useConvexMutation(api.health.createHealthMeasurement);
  const updateWeightEntry = useConvexMutation(api.health.updateWeightEntry);
  const updateMeasurementEntry = useConvexMutation(api.health.updateMeasurementEntry);
  const updateHealthMeasurement = useConvexMutation(api.health.updateHealthMeasurement);
  const updateEntryDayKey = useConvexMutation(api.health.updateEntryDayKey);
  const migrateLegacyHealthMeasurements = useConvexMutation(api.health.migrateLegacyHealthMeasurements);

  const [editingSetup, setEditingSetup] = useState(false);
  const [focusDailyStepsGoalOnSetup, setFocusDailyStepsGoalOnSetup] = useState(false);
  const [savingSetup, setSavingSetup] = useState(false);
  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);
  const [currentWeight, setCurrentWeight] = useState('');
  const [dailyStepsGoal, setDailyStepsGoal] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [lossRate, setLossRate] = useState('0.5');
  const [medication, setMedication] = useState<string>('none');
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);
  const [editingWeight, setEditingWeight] = useState<null | { id: Id<'trackerEvents'>; dayKey: string; weight: string; note: string }>(null);
  const [editingMeasurements, setEditingMeasurements] = useState<null | { id: Id<'trackerEvents'>; dayKey: string; values: Record<string, string>; note: string; fields: string[] }>(null);
  const [editingHealthMeasurement, setEditingHealthMeasurement] = useState<null | { id: Id<'trackerEvents'>; type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, string>; note: string }>(null);
  const hasRunMeasurementMigrationRef = React.useRef(false);

  const medications = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const sideEffects = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const availableMeasurements = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];
  const hasMedicationTracking = setup?.medication !== 'none';

  const activeCycleDay = useCachedQuery(
    api.health.getActiveInjectionCycleDay,
    setup?.isConfigured && hasMedicationTracking ? { dayKey: todayKey } : 'skip',
  );
  const { weightHistory, measurementHistory, healthMeasurementHistory } = useHealthTimeline(
    Boolean(setup?.isConfigured),
    todayKey,
    180,
    false,
  );

  const selectedMeasurementFields = useMemo(() => {
    if (setup?.measurementFields && setup.measurementFields.length > 0) {
      return setup.measurementFields;
    }
    return measurementFields;
  }, [setup?.measurementFields, measurementFields]);

  const dashboardActivityItems = useMemo(() => {
    const cutoffMs = Date.now() - 28 * 24 * 60 * 60 * 1000;

    const weightItems = (weightHistory ?? [])
      .filter((entry) => entry.occurredAt >= cutoffMs)
      .map((entry) => ({
        eventId: String(entry.eventId),
        occurredAt: entry.occurredAt,
        title: t('health.activity_label_weight'),
        summary: `${entry.weight.toFixed(1)} ${t('common.unit_kg')}`,
      }));

    const measurementItems = (measurementHistory ?? [])
      .filter((entry) => entry.occurredAt >= cutoffMs)
      .map((entry) => {
        const detail = Object.entries(entry.values)
          .map(([field, value]) => `${optionLabel('measurements', field)}: ${value}`)
          .join(' · ');
        return {
          eventId: String(entry.eventId),
          occurredAt: entry.occurredAt,
          title: t('health.activity_label_measurements'),
          summary: detail || t('health.activity_summary_generic'),
        };
      });

    const healthMeasurementItems = (healthMeasurementHistory ?? [])
      .filter((entry) => entry.occurredAt >= cutoffMs)
      .map((entry) => {
        const summary = entry.type === 'blood_pressure'
          ? `${entry.values.systolic ?? '--'}/${entry.values.diastolic ?? '--'} ${entry.unit}`
          : `${entry.values.glucose ?? '--'} ${entry.unit}`;
        return {
          eventId: String(entry.eventId),
          occurredAt: entry.occurredAt,
          title: entry.type === 'blood_pressure' ? t('health.activity_label_blood_pressure') : t('health.activity_label_glucose'),
          summary,
        };
      });

    return [...weightItems, ...measurementItems, ...healthMeasurementItems]
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, 8);
  }, [healthMeasurementHistory, measurementHistory, weightHistory]);

  React.useEffect(() => {
    if (!setup) return;
    if (setup.currentWeight !== undefined) setCurrentWeight(String(setup.currentWeight));
    setDailyStepsGoal(setup.monthlyGoalDailySteps !== undefined ? String(setup.monthlyGoalDailySteps) : '');
    if (setup.goalWeight !== undefined) setGoalWeight(String(setup.goalWeight));
    if (setup.desiredLossRate !== undefined) setLossRate(String(setup.desiredLossRate));
    setMedication(setup.medication ?? 'none');
    setMeasurementFields(setup.measurementFields ?? []);
  }, [setup]);

  React.useEffect(() => {
    if (!setup) return;
    if ((!setup.isConfigured || editingSetup) && activeAction !== null) {
      setActiveAction(null);
    }
  }, [setup, editingSetup, activeAction]);

  React.useEffect(() => {
    if (!hasMedicationTracking && (activeAction === 'injection' || activeAction === 'effects')) {
      setActiveAction(null);
    }
  }, [hasMedicationTracking, activeAction]);

  React.useEffect(() => {
    if (!editingSetup) {
      setFocusDailyStepsGoalOnSetup(false);
    }
  }, [editingSetup]);

  React.useEffect(() => {
    if (!setup?.isConfigured || hasRunMeasurementMigrationRef.current) return;
    hasRunMeasurementMigrationRef.current = true;
    void migrateLegacyHealthMeasurements({ limit: 600 });
  }, [migrateLegacyHealthMeasurements, setup?.isConfigured]);

  useKeyboardAction(t('keyboard.done'), () => Keyboard.dismiss());

  const toggleMeasureField = (field: string) => {
    setMeasurementFields((prev) =>
      prev.includes(field) ? prev.filter((item) => item !== field) : [...prev, field],
    );
  };

  const openSetupEditor = () => {
    setFocusDailyStepsGoalOnSetup(false);
    setEditingSetup(true);
  };

  const openStepsGoalEditor = () => {
    setFocusDailyStepsGoalOnSetup(true);
    setEditingSetup(true);
  };

  const handleSaveSetup = async () => {
    const cw = parseLocalizedDecimal(currentWeight);
    const gw = parseLocalizedDecimal(goalWeight);
    const rate = parseLocalizedDecimal(lossRate);
    const parsedDailyStepsGoal = dailyStepsGoal.trim() ? Number.parseInt(dailyStepsGoal.trim(), 10) : undefined;

    if (Number.isNaN(cw) || Number.isNaN(gw) || Number.isNaN(rate)) return;
    if (
      parsedDailyStepsGoal !== undefined &&
      (Number.isNaN(parsedDailyStepsGoal) || parsedDailyStepsGoal <= 0)
    ) {
      return;
    }

    setSavingSetup(true);
    try {
      await saveSetup({
        currentWeight: cw,
        goalWeight: gw,
        desiredLossRate: rate,
        ...(parsedDailyStepsGoal !== undefined ? { dailyGoalSteps: parsedDailyStepsGoal } : {}),
        medication: medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none',
        measurementFields,
        dayKey: todayKey,
      });
      setEditingSetup(false);
      setFocusDailyStepsGoalOnSetup(false);
    } finally {
      setSavingSetup(false);
    }
  };

  const handleLogWeight = async (payload: { dayKey: string; weight: number; note?: string }) => {
    await logWeight({
      dayKey: payload.dayKey,
      weight: payload.weight,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
    setActiveAction(null);
  };

  const handleLogInjection = async (payload: { dayKey: string; medication: string; doseMg: number; site: string; notes?: string }) => {
    await logInjection({
      dayKey: payload.dayKey,
      medication: payload.medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none',
      doseMg: payload.doseMg,
      site: payload.site,
      ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
    });
    setActiveAction(null);
  };

  const handleLogEffects = async (selectedEffects: { effect: string; severity?: number }[], notes: string) => {
    if (!activeCycleDay) return;
    if (selectedEffects.length === 0 && !notes.trim()) return;

    await logInjectionDayEffects({
      injectionEventId: activeCycleDay.injectionEventId,
      dayKey: activeCycleDay.dayKey,
      cycleDay: activeCycleDay.cycleDay,
      sideEffects: selectedEffects,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    setActiveAction(null);
  };

  const handleLogMeasurements = async (payload: { dayKey: string; values: Record<string, number>; note?: string }) => {
    if (Object.keys(payload.values).length === 0) return;

    await logMeasurements({
      dayKey: payload.dayKey,
      data: payload.values,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
    setActiveAction(null);
  };

  const handleCreateHealthMeasurement = async (payload: { type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, number>; note?: string }) => {
    await createHealthMeasurement({
      type: payload.type,
      occurredAt: payload.occurredAt,
      values: payload.values,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
    setActiveAction(null);
  };

  const openDashboardActivityEditor = (eventId: string) => {
    const weightEntry = (weightHistory ?? []).find((entry) => String(entry.eventId) === eventId);
    if (weightEntry) {
      setEditingWeight({
        id: weightEntry.eventId,
        dayKey: weightEntry.dayKey,
        weight: String(weightEntry.weight),
        note: weightEntry.note ?? '',
      });
      return;
    }

    const measurementEntry = (measurementHistory ?? []).find((entry) => String(entry.eventId) === eventId);
    if (measurementEntry) {
      const values = Object.fromEntries(Object.entries(measurementEntry.values).map(([key, value]) => [key, String(value)]));
      const fields = Array.from(new Set([...(setup?.measurementFields ?? []), ...Object.keys(measurementEntry.values)]));
      setEditingMeasurements({ id: measurementEntry.eventId, dayKey: measurementEntry.dayKey, values, note: measurementEntry.note ?? '', fields });
      return;
    }

    const healthEntry = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === eventId);
    if (!healthEntry) return;
    const values = Object.fromEntries(Object.entries(healthEntry.values).map(([key, value]) => [key, String(value ?? '')]));
    setEditingHealthMeasurement({ id: healthEntry.eventId, type: healthEntry.type, occurredAt: healthEntry.occurredAt, values, note: healthEntry.note ?? '' });
  };

  const showSetup = !setup?.isConfigured || editingSetup;
  const showDashboardLoading = !showSetup && dashboard === undefined;
  const showDashboardEmpty = !showSetup && dashboard === null;
  const showEffectsNoCycle = !showSetup && hasMedicationTracking && activeAction === 'effects' && !activeCycleDay;
  const showEffectsEditor = !showSetup && activeAction === 'effects' && Boolean(activeCycleDay);

  React.useEffect(() => {
    devHealthLog('dashboard_mount', { dayKey: todayKey });
    return () => devHealthLog('dashboard_unmount', { dayKey: todayKey });
  }, [todayKey]);

  React.useEffect(() => {
    devHealthLog('dashboard_query_state', {
      setupState: setup === undefined ? 'loading' : setup === null ? 'null' : 'ready',
      isConfigured: setup?.isConfigured,
      dashboardState: dashboard === undefined ? 'loading' : dashboard === null ? 'null' : 'ready',
      refDataState: refData === undefined ? 'loading' : refData === null ? 'null' : 'ready',
      activeCycleDayState: activeCycleDay === undefined ? 'loading' : activeCycleDay === null ? 'null' : 'ready',
    });
  }, [setup, dashboard, refData, activeCycleDay]);

  React.useEffect(() => {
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

  if (!setup) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('health.loading')}</Body>
      </View>
    );
  }

  return (
    <>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        >
          <Stack space={16}>
          {showSetup ? (
            <View>
              <HealthSetupCard
                currentWeight={currentWeight}
                onChangeCurrentWeight={setCurrentWeight}
                dailyStepsGoal={dailyStepsGoal}
                onChangeDailyStepsGoal={setDailyStepsGoal}
                goalWeight={goalWeight}
                onChangeGoalWeight={setGoalWeight}
                medication={medication}
                onSelectMedication={setMedication}
                medications={medications}
                measurementFields={measurementFields}
                onToggleMeasurementField={toggleMeasureField}
                availableMeasurements={availableMeasurements}
                lossRate={lossRate}
                onChangeLossRate={setLossRate}
                autoFocusDailyStepsGoal={focusDailyStepsGoalOnSetup}
                savingSetup={savingSetup}
                onSave={() => void handleSaveSetup()}
                optionLabel={optionLabel}
              />
            </View>
          ) : null}

          {!showSetup && dashboard ? (
            <View>
              <HealthDashboardSection
                dashboard={dashboard}
                onPressEditSetup={openSetupEditor}
                onPressEditStepsGoal={openStepsGoalEditor}
                showInjectionFeatures={hasMedicationTracking}
                optionLabel={optionLabel}
                activityItems={dashboardActivityItems}
                onPressActivityItem={openDashboardActivityEditor}
                quickActions={<HealthQuickActionsCard onSelectAction={setActiveAction} showInjectionActions={hasMedicationTracking} />}
              />
            </View>
          ) : null}

          {showDashboardLoading ? (
            <Card>
              <View className="min-h-32 items-center justify-center gap-3">
                <ActivityIndicator color={colors.primary} />
                <Body color="subtext">{t('common.loading')}</Body>
              </View>
            </Card>
          ) : null}

          {showDashboardEmpty ? (
            <EmptyState
              title={t('health.activity_empty')}
              description={t('health.no_entries_today')}
              actionLabel={t('health.edit_setup')}
              onAction={openSetupEditor}
            />
          ) : null}
          </Stack>
        </ScrollView>
      </View>

      <Modal visible={showEffectsNoCycle} onClose={() => setActiveAction(null)}>
        <Stack space={12}>
          <Body>{t('health.log_side_effects')}</Body>
          <Body color="subtext">{t('health.no_active_cycle')}</Body>
          <Button label={t('health.log_injection')} onPress={() => setActiveAction('injection')} />
        </Stack>
      </Modal>

      <EntryEditModal
        visible={!showSetup && activeAction === 'weight'}
        mode="weight"
        title={t('health.log_weight')}
        initialDayKey={todayKey}
        initialWeight=""
        initialNote=""
        onClose={() => setActiveAction(null)}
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
        initialDayKey={todayKey}
        initialMeasurementValues={{}}
        measurementFields={selectedMeasurementFields}
        initialNote=""
        onClose={() => setActiveAction(null)}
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
        onClose={() => setActiveAction(null)}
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
        onClose={() => setActiveAction(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveHealthMeasurement={(payload) => {
          void handleCreateHealthMeasurement(payload);
        }}
      />

      <EntryEditModal
        visible={!showSetup && hasMedicationTracking && activeAction === 'injection'}
        mode="injection"
        title={t('health.log_injection')}
        initialDayKey={todayKey}
        initialMedication={setup.medication ?? 'mounjaro'}
        initialDoseMg="5"
        initialInjectionSite="stomach"
        availableMedications={medications}
        availableInjectionSites={[...INJECTION_SITES]}
        showMedicationField={false}
        showInjectionSideEffects={false}
        showNoteField={false}
        onClose={() => setActiveAction(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveInjection={(payload) => {
          void handleLogInjection(payload);
        }}
      />

      <EntryEditModal
        visible={hasMedicationTracking && showEffectsEditor}
        mode="side_effects"
        title={t('health.log_side_effects')}
        initialDayKey={todayKey}
        initialSideEffects={activeCycleDay?.existingEffects ?? []}
        availableSideEffects={sideEffects}
        initialNote={activeCycleDay?.existingNotes ?? ''}
        dateFieldMode="locked"
        lockedDateValue={todayKey}
        onClose={() => setActiveAction(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveSideEffects={(payload) => {
          void handleLogEffects(payload.sideEffects, payload.notes ?? '');
        }}
      />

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
        measurementFields={editingMeasurements?.fields ?? [...availableMeasurements]}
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
          void updateHealthMeasurement({
            eventId: editingHealthMeasurement.id,
            type: payload.type,
            occurredAt: payload.occurredAt,
            values: payload.values,
            ...(payload.note ? { note: payload.note } : {}),
          });
          setEditingHealthMeasurement(null);
        }}
      />
    </>
  );
}
