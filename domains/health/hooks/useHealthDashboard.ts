import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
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

export function useHealthDashboard() {
  const router = useRouter();
  const todayKey = toDayKey(new Date());

  const setup = useCachedQuery(api["health/dashboard"].getSetupState, {});
  const dashboard = useCachedQuery(
    api["health/dashboard"].getDashboard,
    setup?.isConfigured ? { dayKey: todayKey, historyDays: 365 } : 'skip',
  );
  const refData = useCachedQuery(api["health/dashboard"].getReferenceData, {});

  const logWeightMutation = useConvexMutation(api["health/weight"].logWeight);
  const logInjectionMutation = useConvexMutation(api["health/medication"].logInjection);
  const logInjectionDayEffectsMutation = useConvexMutation(api["health/medication"].logInjectionDayEffects);
  const logMeasurementsMutation = useConvexMutation(api["health/measurements"].logMeasurements);
  const createHealthMeasurementMutation = useConvexMutation(api["health/measurements"].createHealthMeasurement);

  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);

  const medications = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const sideEffects = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const hasMedicationTracking = setup?.medication !== 'none';

  const activeCycleDay = useCachedQuery(
    api["health/medication"].getActiveInjectionCycleDay,
    setup?.isConfigured && hasMedicationTracking ? { dayKey: todayKey } : 'skip',
  );

  useEffect(() => {
    if (!setup) return;
    if (!setup.isConfigured && activeAction !== null) {
      setActiveAction(null);
    }
  }, [setup, activeAction]);

  useEffect(() => {
    if (!hasMedicationTracking && (activeAction === 'injection' || activeAction === 'effects')) {
      setActiveAction(null);
    }
  }, [hasMedicationTracking, activeAction]);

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

  const navigateToSettings = useCallback(() => {
    router.push('/health/settings');
  }, [router]);

  const showSetup = !setup?.isConfigured;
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
    navigateToSettings,
    navigateToHistory: () => router.push('/health/history'),
  };
}
