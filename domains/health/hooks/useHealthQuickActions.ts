import { useCurrentUserId } from '@/lib/auth';
import { eventRepository, trackerRepository } from '@/lib/repositories';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useState } from 'react';
import type { HealthQuickAction } from '../types/health.types';
import type { HealthEvent } from '@/lib/types/health';
import { warnIfDuplicateTrackers } from '../devLog';

const INJECTION_CYCLE_LENGTH = 7;

function dataAsRecord(data: unknown): Record<string, unknown> {
  return (data ?? {}) as Record<string, unknown>;
}

function isInjectionEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'health' && data.subType === 'injection';
}

export function useHealthQuickActions() {
  const userId = useCurrentUserId();
  const [activeAction, setActiveAction] = useState<HealthQuickAction>(null);
  const [activeCycleDay, setActiveCycleDay] = useState<{
    injectionEventId: string;
    cycleDay: number;
    cycleLength: number;
    dayKey: string;
    existingEffects: { effect: string; severity?: number }[];
    existingNotes: string;
  } | null>(null);

  const closeAction = useCallback(() => {
    setActiveAction(null);
    setActiveCycleDay(null);
  }, []);

  /**
   * Picker context for `HealthQuickActionsFab` (proposal
   * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, option B1a).
   *
   * The FAB keeps its picker UI state locally; the two
   * `trackerRepository.list` reads live here — next to the hook's other
   * tracker reads — so the component holds no persistence logic.
   */
  const loadPickerContext = useCallback(async (): Promise<{
    showInjectionActions: boolean;
    measurementFields: string[];
  } | null> => {
    if (!userId) return null;
    const [medTrackers, measTrackers] = await Promise.all([
      trackerRepository.list(userId, { type: 'medication' }),
      trackerRepository.list(userId, { type: 'measurement' }),
    ]);
    warnIfDuplicateTrackers(medTrackers, 'medication', 'useHealthQuickActions.loadPickerContext');
    warnIfDuplicateTrackers(measTrackers, 'measurement', 'useHealthQuickActions.loadPickerContext');
    const medTracker = medTrackers[0];
    const showInjectionActions = medTracker
      ? ((medTracker.config as Record<string, unknown> ?? {}).selectedMedication !== 'none')
      : false;

    const measTracker = measTrackers[0];
    let measurementFields: string[] = [];
    if (measTracker) {
      const config = (measTracker.config as Record<string, unknown>) ?? {};
      const raw = Array.isArray(config.fields) ? config.fields : [];
      measurementFields = raw.filter((f): f is string => typeof f === 'string');
    }
    return { showInjectionActions, measurementFields };
  }, [userId]);

  const withClose = useCallback(<T extends (...args: never[]) => Promise<unknown>>(fn: T): T => {
    return (async (...args: Parameters<T>) => {
      try {
        return await fn(...args);
      } finally {
        setActiveAction(null);
        setActiveCycleDay(null);
      }
    }) as T;
  }, []);

  const loadActiveCycleDay = useCallback(async () => {
    if (!userId) return null;
    const medicationTrackers = await trackerRepository.list(userId, { type: 'medication' });
    warnIfDuplicateTrackers(medicationTrackers, 'medication', 'useHealthQuickActions.loadActiveCycleDay');
    const medicationTracker = medicationTrackers[0];
    if (!medicationTracker) return null;

    const events = await eventRepository.listByTracker(userId, medicationTracker.id, { limit: 10 });
    const injectionEvents = events.filter(isInjectionEvent);
    const latestInjection = injectionEvents[0];
    if (!latestInjection) return null;

    const todayKey = toDayKey(new Date());
    const elapsed = Math.max(0, Math.round(
      (new Date(todayKey + 'T00:00:00Z').getTime() - new Date(latestInjection.dayKey + 'T00:00:00Z').getTime())
      / (1000 * 60 * 60 * 24)
    )) + 1;

    const cycleLength = typeof latestInjection.cycleLength === 'number' && latestInjection.cycleLength > 0
      ? latestInjection.cycleLength
      : INJECTION_CYCLE_LENGTH;
    const currentCycleDay = Math.min(elapsed, cycleLength);

    if (currentCycleDay < 1 || currentCycleDay > cycleLength) return null;

    return {
      injectionEventId: latestInjection.id,
      cycleDay: currentCycleDay,
      cycleLength,
      dayKey: todayKey,
      existingEffects: [] as { effect: string; severity?: number }[],
      existingNotes: '',
    };
  }, [userId]);

  const handleEffectsPress = useCallback(async () => {
    const cycle = await loadActiveCycleDay();
    if (!cycle) {
      setActiveAction('effects');
      return;
    }
    setActiveCycleDay(cycle);
    setActiveAction('effects');
  }, [loadActiveCycleDay]);

  const handleLogWeight = withClose(async (payload: { dayKey: string; weight: number; note?: string }) => {
    if (!userId) return;
    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'weight');
    if (!tracker) return;

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'weight',
      occurredAt: now,
      dayKey: payload.dayKey,
      data: {
        entryType: 'weight' as const,
        weight: payload.weight,
        ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleLogInjection = withClose(async (payload: { dayKey: string; medication: string; doseMg: number; site: string; notes?: string }) => {
    if (!userId) return;
    const now = Date.now();
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'medication');
    if (!tracker) return;

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'medication',
      occurredAt: now,
      dayKey: payload.dayKey,
      cycleLength: INJECTION_CYCLE_LENGTH,
      data: {
        entryType: 'health' as const,
        subType: 'injection' as const,
        payload: {
          medication: payload.medication,
          doseMg: payload.doseMg,
          site: payload.site,
          cycleLength: INJECTION_CYCLE_LENGTH,
          ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });

    await trackerRepository.update(tracker.id, {
      enabled: payload.medication !== 'none',
      config: {
        ...((tracker.config as Record<string, unknown>) ?? {}),
        selectedMedication: payload.medication,
      },
    });
  });

  const handleLogEffects = withClose(async (selectedEffects: { effect: string; severity?: number }[], notes: string) => {
    if (!userId) return;
    if (!activeCycleDay) return;
    if (selectedEffects.length === 0 && !notes.trim()) return;

    const now = Date.now();
    const parentEvent = await eventRepository.getById(activeCycleDay.injectionEventId);
    if (!parentEvent) return;

    await eventRepository.create({
      userId,
      trackerId: parentEvent.trackerId,
      trackerType: parentEvent.trackerType,
      occurredAt: now,
      dayKey: activeCycleDay.dayKey,
      parentEventId: activeCycleDay.injectionEventId,
      cycleDay: activeCycleDay.cycleDay,
      cycleLength: activeCycleDay.cycleLength,
      data: {
        entryType: 'health' as const,
        subType: 'injection_day_effects' as const,
        payload: {
          sideEffects: selectedEffects,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleLogMeasurements = withClose(async (payload: { dayKey: string; values: Record<string, number>; note?: string }) => {
    if (!userId) return;
    if (Object.keys(payload.values).length === 0) return;

    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'measurement');
    if (!tracker) return;

    const now = Date.now();
    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'measurement',
      occurredAt: now,
      dayKey: payload.dayKey,
      data: {
        entryType: 'measurements' as const,
        ...payload.values,
        ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  const handleCreateHealthMeasurement = withClose(async (payload: { type: 'blood_pressure' | 'glucose'; occurredAt: number; values: Record<string, number>; note?: string }) => {
    if (!userId) return;
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const tracker = trackers.find((t) => t.type === 'measurement');
    if (!tracker) return;

    const dayKey = toDayKey(new Date(payload.occurredAt));

    await eventRepository.create({
      userId,
      trackerId: tracker.id,
      trackerType: 'measurement',
      occurredAt: payload.occurredAt,
      dayKey,
      data: {
        entryType: 'health' as const,
        subType: 'measurement' as const,
        payload: {
          type: payload.type,
          values: payload.values,
          unit: payload.type === 'blood_pressure' ? 'mmHg' : 'mg/dL',
          ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
        },
      } as import('@/lib/types/health').HealthEventData,
      source: 'manual',
    });
  });

  return {
    activeAction,
    activeCycleDay,
    setActiveAction,
    closeAction,
    loadPickerContext,
    handleEffectsPress,
    handleLogWeight,
    handleLogInjection,
    handleLogEffects,
    handleLogMeasurements,
    handleCreateHealthMeasurement,
  };
}
