import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import type { HealthEvent, TrackerType } from '@/lib/types/health';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { warnIfDuplicateTrackers } from '../devLog';

function dataAsRecord(data: unknown): Record<string, unknown> {
  return (data ?? {}) as Record<string, unknown>;
}

function isWeightEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'weight';
}

function isMeasurementEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'measurements';
}

function isHealthMeasurementEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'health' &&
    (data.subType === 'measurement' || data.subType === 'blood_pressure' || data.subType === 'blood_glucose');
}

function isInjectionEvent(event: HealthEvent): boolean {
  const data = dataAsRecord(event.data);
  return data.entryType === 'health' && data.subType === 'injection';
}

interface WeightHistoryItem {
  eventId: string;
  dayKey: string;
  weight: number;
  note?: string;
}

interface MeasurementHistoryItem {
  eventId: string;
  dayKey: string;
  values: Record<string, number | string>;
  note?: string;
}

interface HealthMeasurementHistoryItem {
  eventId: string;
  dayKey: string;
  type: 'blood_pressure' | 'glucose';
  occurredAt: number;
  values: Record<string, number | undefined>;
  unit: string;
  note?: string;
}

interface InjectionCycleItem {
  injection: {
    _id: string;
    dayKey: string;
    medication: string;
    doseMg: number;
    site: string;
    cycleLength: number;
  };
  dayStatuses: { cycleDay: number; effectsCount: number; reached: boolean }[];
}

interface HealthTimelineData {
  weightHistory: WeightHistoryItem[];
  measurementHistory: MeasurementHistoryItem[];
  healthMeasurementHistory: HealthMeasurementHistoryItem[];
  injectionCycles: InjectionCycleItem[];
}

const EMPTY_TIMELINE: HealthTimelineData = {
  weightHistory: [],
  measurementHistory: [],
  healthMeasurementHistory: [],
  injectionCycles: [],
};

function projectWeightHistory(events: HealthEvent[]): WeightHistoryItem[] {
  return events
    .filter(isWeightEvent)
    .map((event) => {
      const data = dataAsRecord(event.data);
      return {
        eventId: event.id,
        dayKey: event.dayKey,
        weight: (data.weight as number) ?? 0,
        note: typeof data.note === 'string' ? data.note : undefined,
      };
    });
}

function projectMeasurementHistory(events: HealthEvent[]): MeasurementHistoryItem[] {
  return events
    .filter(isMeasurementEvent)
    .map((event) => {
      const data = dataAsRecord(event.data);
      const values: Record<string, number | string> = {};
      for (const key of Object.keys(data)) {
        if (key === 'entryType' || key === 'note') continue;
        const val = (data as Record<string, unknown>)[key];
        if (typeof val === 'number') values[key] = val;
        else if (typeof val === 'string') values[key] = val;
      }
      return {
        eventId: event.id,
        dayKey: event.dayKey,
        values,
        note: typeof data.note === 'string' ? data.note : undefined,
      };
    });
}

function projectHealthMeasurementHistory(events: HealthEvent[]): HealthMeasurementHistoryItem[] {
  return events
    .filter(isHealthMeasurementEvent)
    .map((event) => {
      const data = dataAsRecord(event.data);
      const payload = (data.payload as Record<string, unknown>) ?? {};
      const type = (payload.type as 'blood_pressure' | 'glucose') ?? 'blood_pressure';
      const values = (payload.values as Record<string, number | undefined>) ?? {};
      const unit = (payload.unit as string) ?? '';
      const note = typeof payload.note === 'string' ? payload.note : undefined;
      return {
        eventId: event.id,
        dayKey: event.dayKey,
        type,
        occurredAt: event.occurredAt,
        values,
        unit,
        note,
      };
    });
}

function projectInjectionCycles(events: HealthEvent[], todayKey: string): InjectionCycleItem[] {
  return events
    .filter(isInjectionEvent)
    .slice(0, 24)
    .map((event) => {
      const eventData = dataAsRecord(event.data);
      const payload = (eventData.payload as Record<string, unknown>) ?? {};
      const medication = (payload.medication as string) ?? 'none';
      const doseMg = (payload.doseMg as number) ?? 0;
      const site = (payload.site as string) ?? '';
      const cycleLength = (event.cycleLength as number) ?? 7;

      const elapsed = Math.max(0, Math.round((new Date(todayKey + 'T00:00:00Z').getTime() - new Date(event.dayKey + 'T00:00:00Z').getTime()) / (1000 * 60 * 60 * 24))) + 1;

      const dayStatuses = Array.from({ length: cycleLength }, (_, idx) => {
        const cycleDay = idx + 1;
        const reached = cycleDay <= elapsed;
        return { cycleDay, effectsCount: 0, reached };
      });

      return {
        injection: {
          _id: event.id,
          dayKey: event.dayKey,
          medication,
          doseMg,
          site,
          cycleLength,
        },
        dayStatuses,
      };
    });
}

function projectByTrackerType(
  type: TrackerType,
  events: HealthEvent[],
  todayKey: string,
): HealthTimelineData {
  switch (type) {
    case 'weight':
      return { ...EMPTY_TIMELINE, weightHistory: projectWeightHistory(events) };
    case 'measurement':
      return {
        ...EMPTY_TIMELINE,
        measurementHistory: projectMeasurementHistory(events),
        healthMeasurementHistory: projectHealthMeasurementHistory(events),
      };
    case 'medication':
      return { ...EMPTY_TIMELINE, injectionCycles: projectInjectionCycles(events, todayKey) };
    default:
      return EMPTY_TIMELINE;
  }
}

export interface HealthTimelineRange {
  /** Days of history to project (default 365). */
  days?: number;
}

export interface EditingCycleRef {
  injectionEventId: string;
  cycleDay: number;
}

export interface HealthHistorySetup {
  isConfigured: boolean;
  medication: string;
  measurementFields: string[];
}

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

interface SelectedCycleDay {
  cycleDay: number;
  dayKey: string;
  eventId?: string;
  effects: SideEffectEntry[];
  notes: string;
}

type HistoryEventPatch = Partial<Pick<HealthEvent, 'data' | 'cycleDay' | 'cycleLength' | 'source' | 'dayKey' | 'occurredAt'>>;
type NewCycleDayEvent = Omit<HealthEvent, 'createdAt' | 'updatedAt' | 'id'>;

/**
 * Health history timeline: the single query-hook for the history tab.
 *
 * Projects weight / measurement / health-measurement / injection-cycle
 * history over the selected tracker (`null` = all trackers, the default
 * history-tab behavior) and range. Folds in the former
 * `useHealthHistorySetup` (tracker config probe),
 * `useHealthHistoryMutations` (event CRUD) and `useInjectionCycle`
 * (cycle-day editor, reactive to `useWriteCount(['health_events'])`).
 *
 * Reads go screen -> hook -> trackerRepository.list /
 * eventRepository.listByTracker -> SQLite; the `useSwipeableTab`
 * refreshKey + writeCount invalidate the snapshot, so a single-entity
 * write refreshes the timeline — callers keep no manual refresh counter.
 */
export function useHealthTimeline(
  trackerId: string | null,
  range: HealthTimelineRange = { days: 365 },
  editingCycle: EditingCycleRef | null = null,
) {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const todayKey = toDayKey(new Date());
  const rangeDays = range.days ?? 365;
  const load = useCallback(async (): Promise<HealthTimelineData> => {
    if (!userId) return EMPTY_TIMELINE;
    const since = Date.now() - rangeDays * 24 * 60 * 60 * 1000;

    if (trackerId) {
      const tracker = await trackerRepository.getById(trackerId);
      if (!tracker || tracker.userId !== userId) return EMPTY_TIMELINE;
      const events = await eventRepository.listByTracker(userId, trackerId, {
        limit: Math.max(140, rangeDays),
        since,
      });
      return projectByTrackerType(tracker.type, events, todayKey);
    }

    const [weightTrackers, measurementTrackers, medicationTrackers] = await Promise.all([
      trackerRepository.list(userId, { type: 'weight' }),
      trackerRepository.list(userId, { type: 'measurement' }),
      trackerRepository.list(userId, { type: 'medication' }),
    ]);
    const weightTracker = weightTrackers[0];
    const measurementTracker = measurementTrackers[0];
    const medicationTracker = medicationTrackers[0];
    warnIfDuplicateTrackers(weightTrackers, 'weight', 'useHealthTimeline');
    warnIfDuplicateTrackers(measurementTrackers, 'measurement', 'useHealthTimeline');
    warnIfDuplicateTrackers(medicationTrackers, 'medication', 'useHealthTimeline');

    if (!weightTracker) return EMPTY_TIMELINE;

    const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
    const medicationActive =
      medicationTracker?.enabled !== false && medicationConfig.selectedMedication !== 'none';

    const [weightEvents, measurementEvents, medicationEvents] = await Promise.all([
      eventRepository.listByTracker(userId, weightTracker.id, { limit: Math.max(140, rangeDays), since }),
      measurementTracker
        ? eventRepository.listByTracker(userId, measurementTracker.id, { limit: Math.max(140, rangeDays), since })
        : Promise.resolve<HealthEvent[]>([]),
      medicationActive
        ? eventRepository.listByTracker(userId, medicationTracker!.id, {
            limit: 240,
            since,
          })
        : Promise.resolve<HealthEvent[]>([]),
    ]);

    return {
      weightHistory: projectWeightHistory(weightEvents),
      measurementHistory: projectMeasurementHistory(measurementEvents),
      healthMeasurementHistory: projectHealthMeasurementHistory(measurementEvents),
      injectionCycles: medicationActive ? projectInjectionCycles(medicationEvents, todayKey) : [],
    };
  }, [userId, trackerId, rangeDays, todayKey]);
  const runtimeKey = userId
    ? `user:${userId}:health.timeline:v1:tracker=${trackerId ?? 'all'}&days=${rangeDays}&day=${todayKey}`
    : `health.timeline:anonymous:v1:tracker=${trackerId ?? 'all'}&days=${rangeDays}&day=${todayKey}`;
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const snapshot = useQueryRuntime<HealthTimelineData>(runtimeKey, load, runtimeOptions);
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (
      previousRefreshKey.current !== refreshKey ||
      previousWriteCount.current !== writeCount
    ) {
      queryRuntime.invalidate({ key: runtimeKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [refreshKey, runtimeKey, writeCount]);
  const data = snapshot?.data;
  const refetch = useCallback(async () => {
    await queryRuntime.fetch(runtimeKey, load, runtimeOptions);
  }, [load, runtimeKey, runtimeOptions]);

  const loadSetup = useCallback(async (): Promise<HealthHistorySetup> => {
    if (!userId) return { isConfigured: false, medication: 'none', measurementFields: [] };
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const weightTracker = trackers.find((tracker) => tracker.type === 'weight');
    const medicationTracker = trackers.find((tracker) => tracker.type === 'medication');
    const measurementTracker = trackers.find((tracker) => tracker.type === 'measurement');
    const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
    const measurementConfig = (measurementTracker?.config ?? {}) as Record<string, unknown>;
    const selectedFieldsRaw = Array.isArray(measurementConfig.fields)
      ? measurementConfig.fields
      : [];
    return {
      isConfigured: Boolean(weightTracker),
      medication:
        typeof medicationConfig.selectedMedication === 'string'
          ? medicationConfig.selectedMedication
          : 'none',
      measurementFields: selectedFieldsRaw.filter(
        (item): item is string => typeof item === 'string',
      ),
    };
  }, [userId]);
  const setupRuntimeKey = userId
    ? `user:${userId}:health.history.setup:v1`
    : 'health.history.setup:anonymous:v1';
  const setupRuntimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const setupSnapshot = useQueryRuntime<HealthHistorySetup>(setupRuntimeKey, loadSetup, setupRuntimeOptions);
  const previousSetupWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousSetupWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: setupRuntimeKey });
    }
    previousSetupWriteCount.current = writeCount;
  }, [setupRuntimeKey, writeCount]);

  const editorWriteCount = useWriteCount(['health_events']);
  const [selectedCycleDay, setSelectedCycleDay] = useState<SelectedCycleDay | null>(null);
  const prevEditingCycleRef = useRef(editingCycle);
  const prevEditorWriteCountRef = useRef(editorWriteCount);

  useEffect(() => {
    if (editingCycle === prevEditingCycleRef.current && editorWriteCount === prevEditorWriteCountRef.current) return;
    prevEditingCycleRef.current = editingCycle;
    prevEditorWriteCountRef.current = editorWriteCount;

    if (!editingCycle || !userId) {
      setSelectedCycleDay(null);
      return;
    }

    let cancelled = false;

    eventRepository.listByParent(userId, editingCycle.injectionEventId).then((childEvents) => {
      if (cancelled) return;

      const matching = childEvents.find((e) => e.cycleDay === editingCycle.cycleDay);
      if (!matching) {
        setSelectedCycleDay({
          cycleDay: editingCycle.cycleDay,
          dayKey: '',
          effects: [],
          notes: '',
        });
        return;
      }

      const data = dataAsRecord(matching.data);
      const payload = (data.payload as Record<string, unknown>) ?? {};
      const sideEffects = (payload.sideEffects as SideEffectEntry[]) ?? [];
      const notes = typeof payload.notes === 'string' ? payload.notes : '';

      setSelectedCycleDay({
        cycleDay: editingCycle.cycleDay,
        dayKey: matching.dayKey,
        eventId: matching.id,
        effects: sideEffects,
        notes,
      });
    });

    return () => { cancelled = true; };
  }, [editingCycle, userId, editorWriteCount]);

  const selectedCycle = useMemo(() => {
    if (!editingCycle || !userId) return null;
    return {
      injection: {
        _id: editingCycle.injectionEventId,
      },
    };
  }, [editingCycle, userId]);

  const deleteHistoryEvent = useCallback(async (eventId: string) => {
    await eventRepository.delete(eventId);
  }, []);
  const deleteInjectionCycle = useCallback(async (userIdArg: string, injectionEventId: string) => {
    const children = await eventRepository.listByParent(userIdArg, injectionEventId);
    for (const child of children) {
      await eventRepository.delete(child.id);
    }
    await eventRepository.delete(injectionEventId);
  }, []);
  const updateHistoryEvent = useCallback(async (eventId: string, patch: HistoryEventPatch) => {
    await eventRepository.update(eventId, patch);
  }, []);
  const getHistoryEvent = useCallback(async (eventId: string) => {
    return eventRepository.getById(eventId);
  }, []);
  const createCycleDayEvent = useCallback(async (data: NewCycleDayEvent) => {
    await eventRepository.create(data);
  }, []);
  const deleteCycleDayEvent = useCallback(async (userIdArg: string, injectionEventId: string, cycleDay: number) => {
    const children = await eventRepository.listByParent(userIdArg, injectionEventId);
    const child = children.find((entry) => entry.cycleDay === cycleDay);
    if (child) {
      await eventRepository.delete(child.id);
    }
  }, []);

  return {
    setup: setupSnapshot?.data,
    ...(data ?? EMPTY_TIMELINE),
    selectedCycle,
    selectedCycleDay,
    isLoading: snapshot === undefined || (data === undefined && snapshot.isRefreshing),
    isRefreshing: data !== undefined && snapshot?.isRefreshing === true,
    error: snapshot?.error,
    refetch,
    deleteHistoryEvent,
    deleteInjectionCycle,
    updateHistoryEvent,
    getHistoryEvent,
    createCycleDayEvent,
    deleteCycleDayEvent,
  };
}
