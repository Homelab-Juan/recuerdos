import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSwipeableTab } from '@/shared/ui/components';
import type { HealthEvent } from '@/lib/types/health';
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

export function useHealthTimeline(
  enabled: boolean,
  todayKey: string,
  limit = 140,
  includeInjectionCycles = true,
) {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const load = useCallback(async (): Promise<HealthTimelineData> => {
    if (!enabled) return { weightHistory: [], measurementHistory: [], healthMeasurementHistory: [], injectionCycles: [] };
    if (!userId) return { weightHistory: [], measurementHistory: [], healthMeasurementHistory: [], injectionCycles: [] };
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

      const now = Date.now();
      const since = now - 365 * 24 * 60 * 60 * 1000;

    const [weightEvents, measurementEvents, medicationEvents] = await Promise.all([
        weightTracker
          ? eventRepository.listByTracker(userId, weightTracker.id, { limit: Math.max(limit, 365), since })
          : Promise.resolve<HealthEvent[]>([]),
        measurementTracker
          ? eventRepository.listByTracker(userId, measurementTracker.id, { limit: Math.max(limit, 365), since })
          : Promise.resolve<HealthEvent[]>([]),
        medicationTracker
          ? eventRepository.listByTracker(userId, medicationTracker.id, {
              limit: includeInjectionCycles ? 240 : 0,
              since,
            })
          : Promise.resolve<HealthEvent[]>([]),
    ]);

    const weightHistory: WeightHistoryItem[] = weightEvents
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

        const measurementHistory: MeasurementHistoryItem[] = measurementEvents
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

        const healthMeasurementHistory: HealthMeasurementHistoryItem[] = measurementEvents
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

        const injectionCycles: InjectionCycleItem[] = includeInjectionCycles
          ? medicationEvents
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
              })
          : [];

    return {
          weightHistory,
          measurementHistory,
          healthMeasurementHistory,
          injectionCycles,
        };
  }, [enabled, userId, todayKey, limit, includeInjectionCycles]);
  const runtimeKey = userId
    ? `user:${userId}:health.timeline:v1:enabled=${enabled}&day=${todayKey}&limit=${limit}&injections=${includeInjectionCycles}`
    : `health.timeline:anonymous:v1:enabled=${enabled}&day=${todayKey}&limit=${limit}&injections=${includeInjectionCycles}`;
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
  return {
    ...(data ?? {
    weightHistory: [],
    measurementHistory: [],
    healthMeasurementHistory: [],
    injectionCycles: [],
    }),
    isLoading: enabled && (snapshot === undefined || (data === undefined && snapshot.isRefreshing)),
    isRefreshing: enabled && data !== undefined && snapshot?.isRefreshing === true,
    error: snapshot?.error,
    refetch,
  };
}

export interface HealthHistorySetup {
  isConfigured: boolean;
  medication: string;
  measurementFields: string[];
}

/**
 * History setup probe for `HealthHistoryScreen` (S-A §3.2).
 *
 * Owns the `trackerRepository.list` read the screen used to run inline, on
 * the same `useSwipeableTab` + `useQueryRuntime` shape as the timeline.
 */
export function useHealthHistorySetup(): {
  setup: HealthHistorySetup | undefined;
  isLoading: boolean;
} {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['health_trackers', 'health_events']);
  const load = useCallback(async (): Promise<HealthHistorySetup> => {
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
  const runtimeKey = userId
    ? `user:${userId}:health.history.setup:v1`
    : 'health.history.setup:anonymous:v1';
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const snapshot = useQueryRuntime<HealthHistorySetup>(runtimeKey, load, runtimeOptions);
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
  return {
    setup: snapshot?.data,
    isLoading: snapshot?.data === undefined && (snapshot === undefined || snapshot.isRefreshing),
  };
}

type HistoryEventPatch = Partial<Pick<HealthEvent, 'data' | 'cycleDay' | 'cycleLength' | 'source' | 'dayKey' | 'occurredAt'>>;
type NewCycleDayEvent = Omit<HealthEvent, 'createdAt' | 'updatedAt' | 'id'>;

/**
 * History mutations for `HealthHistoryScreen` (S-A §3.2).
 *
 * Thin wrappers over `eventRepository` so the screen layer performs no
 * persistence directly. Every write goes through SQLite + `enqueueWrite`,
 * whose `bumpWriteCount` refreshes the timeline/setup subscriptions above —
 * callers must not keep a manual refresh counter.
 */
export function useHealthHistoryMutations(): {
  deleteHistoryEvent: (eventId: string) => Promise<void>;
  deleteInjectionCycle: (userId: string, injectionEventId: string) => Promise<void>;
  updateHistoryEvent: (eventId: string, patch: HistoryEventPatch) => Promise<void>;
  getHistoryEvent: (eventId: string) => Promise<HealthEvent | null>;
  createCycleDayEvent: (data: NewCycleDayEvent) => Promise<void>;
  deleteCycleDayEvent: (userId: string, injectionEventId: string, cycleDay: number) => Promise<void>;
} {
  const deleteHistoryEvent = useCallback(async (eventId: string) => {
    await eventRepository.delete(eventId);
  }, []);
  const deleteInjectionCycle = useCallback(async (userId: string, injectionEventId: string) => {
    const children = await eventRepository.listByParent(userId, injectionEventId);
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
  const deleteCycleDayEvent = useCallback(async (userId: string, injectionEventId: string, cycleDay: number) => {
    const children = await eventRepository.listByParent(userId, injectionEventId);
    const child = children.find((entry) => entry.cycleDay === cycleDay);
    if (child) {
      await eventRepository.delete(child.id);
    }
  }, []);
  return {
    deleteHistoryEvent,
    deleteInjectionCycle,
    updateHistoryEvent,
    getHistoryEvent,
    createCycleDayEvent,
    deleteCycleDayEvent,
  };
}
