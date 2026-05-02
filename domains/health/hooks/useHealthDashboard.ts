import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';
import { parseLocalizedDecimal } from '@/utils/numberUtils';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { HealthQuickAction } from '../types/health.types';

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

export function useHealthDashboard() {
  const router = useRouter();
  const todayKey = toDayKey(new Date());

  const setup = useCachedQuery(api["health/dashboard"].getSetupState, {});
  const dashboard = useCachedQuery(
    api["health/dashboard"].getDashboard,
    setup?.isConfigured ? { dayKey: todayKey, historyDays: 365 } : 'skip',
  );
  const refData = useCachedQuery(api["health/dashboard"].getReferenceData, {});

  const saveSetupMutation = useConvexMutation(api["health/weight"].saveSetup);
  const logWeightMutation = useConvexMutation(api["health/weight"].logWeight);
  const logInjectionMutation = useConvexMutation(api["health/medication"].logInjection);
  const logInjectionDayEffectsMutation = useConvexMutation(api["health/medication"].logInjectionDayEffects);
  const logMeasurementsMutation = useConvexMutation(api["health/measurements"].logMeasurements);
  const createHealthMeasurementMutation = useConvexMutation(api["health/measurements"].createHealthMeasurement);

  const [editingSetup, setEditingSetup] = useState(false);
  const [focusDailyStepsGoalOnSetup, setFocusDailyStepsGoalOnSetup] = useState(false);
  const [savingSetup, setSavingSetup] = useState(false);
  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);

  const [currentWeight, setCurrentWeight] = useState('');
  const [dailyStepsGoal, setDailyStepsGoal] = useState('');
  const [dailyCaloriesGoal, setDailyCaloriesGoal] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [lossRate, setLossRate] = useState('0.5');
  const [medication, setMedication] = useState<string>('none');
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);

  const medications = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const sideEffects = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const availableMeasurements = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];
  const hasMedicationTracking = setup?.medication !== 'none';

  const activeCycleDay = useCachedQuery(
    api["health/medication"].getActiveInjectionCycleDay,
    setup?.isConfigured && hasMedicationTracking ? { dayKey: todayKey } : 'skip',
  );

  const selectedMeasurementFields = useMemo(() => {
    if (setup?.measurementFields && setup.measurementFields.length > 0) {
      return setup.measurementFields;
    }
    return measurementFields;
  }, [setup?.measurementFields, measurementFields]);

  useEffect(() => {
    if (!setup) return;
    if (setup.currentWeight !== undefined) setCurrentWeight(String(setup.currentWeight));
    setDailyStepsGoal(setup.monthlyGoalDailySteps !== undefined ? String(setup.monthlyGoalDailySteps) : '');
    setDailyCaloriesGoal(setup.dailyGoalCalories !== undefined ? String(setup.dailyGoalCalories) : '');
    if (setup.goalWeight !== undefined) setGoalWeight(String(setup.goalWeight));
    if (setup.desiredLossRate !== undefined) setLossRate(String(setup.desiredLossRate));
    setMedication(setup.medication ?? 'none');
    setMeasurementFields(setup.measurementFields ?? []);
  }, [setup]);

  useEffect(() => {
    if (!setup) return;
    if ((!setup.isConfigured || editingSetup) && activeAction !== null) {
      setActiveAction(null);
    }
  }, [setup, editingSetup, activeAction]);

  useEffect(() => {
    if (!hasMedicationTracking && (activeAction === 'injection' || activeAction === 'effects')) {
      setActiveAction(null);
    }
  }, [hasMedicationTracking, activeAction]);

  useEffect(() => {
    if (!editingSetup) {
      setFocusDailyStepsGoalOnSetup(false);
    }
  }, [editingSetup]);

  const toggleMeasureField = useCallback((field: string) => {
    setMeasurementFields((prev) =>
      prev.includes(field) ? prev.filter((item) => item !== field) : [...prev, field],
    );
  }, []);

  const openSetupEditor = useCallback(() => {
    setFocusDailyStepsGoalOnSetup(false);
    setEditingSetup(true);
  }, []);

  const openStepsGoalEditor = useCallback(() => {
    setFocusDailyStepsGoalOnSetup(true);
    setEditingSetup(true);
  }, []);

  const closeAction = useCallback(() => {
    setActiveAction(null);
  }, []);

  const withClose = useCallback(<T extends (...args: never[]) => Promise<unknown>>(fn: T): T => {
    return (async (...args: Parameters<T>) => {
      try {
        return await fn(...args);
      } finally {
        setActiveAction(null);
      }
    }) as T;
  }, []);

  const handleSaveSetup = useCallback(async () => {
    const cw = parseLocalizedDecimal(currentWeight);
    const gw = parseLocalizedDecimal(goalWeight);
    const rate = parseLocalizedDecimal(lossRate);
    const parsedDailyStepsGoal = dailyStepsGoal.trim() ? Number.parseInt(dailyStepsGoal.trim(), 10) : undefined;
    const parsedDailyCaloriesGoal = dailyCaloriesGoal.trim() ? Number.parseInt(dailyCaloriesGoal.trim(), 10) : undefined;

    if (Number.isNaN(cw) || Number.isNaN(gw) || Number.isNaN(rate)) return;
    if (
      parsedDailyStepsGoal !== undefined &&
      (Number.isNaN(parsedDailyStepsGoal) || parsedDailyStepsGoal <= 0)
    ) {
      return;
    }
    if (
      parsedDailyCaloriesGoal !== undefined &&
      (Number.isNaN(parsedDailyCaloriesGoal) || parsedDailyCaloriesGoal <= 0)
    ) {
      return;
    }

    setSavingSetup(true);
    try {
      await saveSetupMutation({
        currentWeight: cw,
        goalWeight: gw,
        desiredLossRate: rate,
        ...(parsedDailyStepsGoal !== undefined ? { dailyGoalSteps: parsedDailyStepsGoal } : {}),
        ...(parsedDailyCaloriesGoal !== undefined ? { dailyGoalCalories: parsedDailyCaloriesGoal } : {}),
        medication: medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none',
        measurementFields,
        dayKey: todayKey,
      });
      setEditingSetup(false);
      setFocusDailyStepsGoalOnSetup(false);
    } finally {
      setSavingSetup(false);
    }
  }, [saveSetupMutation, currentWeight, goalWeight, lossRate, dailyStepsGoal, dailyCaloriesGoal, medication, measurementFields, todayKey]);

  const handleLogWeight = withClose(async (payload: { dayKey: string; weight: number; note?: string }) => {
    await logWeightMutation({
      dayKey: payload.dayKey,
      weight: payload.weight,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
  });

  const handleLogInjection = withClose(async (payload: { dayKey: string; medication: string; doseMg: number; site: string; notes?: string }) => {
    await logInjectionMutation({
      dayKey: payload.dayKey,
      medication: payload.medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none',
      doseMg: payload.doseMg,
      site: payload.site,
      ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
    });
  });

  const handleLogEffects = withClose(async (selectedEffects: { effect: string; severity?: number }[], notes: string) => {
    if (!activeCycleDay) return;
    if (selectedEffects.length === 0 && !notes.trim()) return;

    await logInjectionDayEffectsMutation({
      injectionEventId: activeCycleDay.injectionEventId,
      dayKey: activeCycleDay.dayKey,
      cycleDay: activeCycleDay.cycleDay,
      sideEffects: selectedEffects,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  });

  const handleLogMeasurements = withClose(async (payload: { dayKey: string; values: Record<string, number>; note?: string }) => {
    if (Object.keys(payload.values).length === 0) return;

    await logMeasurementsMutation({
      dayKey: payload.dayKey,
      data: payload.values,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
  });

  const handleCreateHealthMeasurement = withClose(async (payload: { type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, number>; note?: string }) => {
    await createHealthMeasurementMutation({
      type: payload.type,
      occurredAt: payload.occurredAt,
      values: payload.values,
      ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
    });
  });

  const showSetup = !setup?.isConfigured || editingSetup;
  const showDashboardLoading = !showSetup && dashboard === undefined;
  const showDashboardEmpty = !showSetup && dashboard === null;
  const showEffectsNoCycle = !showSetup && hasMedicationTracking && activeAction === 'effects' && !activeCycleDay;
  const showEffectsEditor = !showSetup && activeAction === 'effects' && Boolean(activeCycleDay);

  return {
    isLoading: !setup,
    setup,
    dashboard,
    hasMedicationTracking,
    activeCycleDay,
    selectedMeasurementFields,
    medications,
    sideEffects,
    availableMeasurements,
    showSetup,
    showDashboardLoading,
    showDashboardEmpty,
    showEffectsNoCycle,
    showEffectsEditor,
    activeAction,
    editingSetup,
    focusDailyStepsGoalOnSetup,
    savingSetup,
    currentWeight,
    dailyStepsGoal,
    dailyCaloriesGoal,
    goalWeight,
    lossRate,
    medication,
    measurementFields,
    setCurrentWeight,
    setDailyStepsGoal,
    setDailyCaloriesGoal,
    setGoalWeight,
    setLossRate,
    setMedication,
    setActiveAction,
    toggleMeasureField,
    openSetupEditor,
    openStepsGoalEditor,
    closeAction,
    handleSaveSetup,
    handleLogWeight,
    handleLogInjection,
    handleLogEffects,
    handleLogMeasurements,
    handleCreateHealthMeasurement,
    navigateToHistory: () => router.push('/health/history'),
  };
}