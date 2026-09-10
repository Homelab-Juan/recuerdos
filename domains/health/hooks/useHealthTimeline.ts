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
  localRefreshKey = 0,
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
  const previousLocalRefreshKey = useRef(localRefreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (
      previousRefreshKey.current !== refreshKey ||
      previousLocalRefreshKey.current !== localRefreshKey ||
      previousWriteCount.current !== writeCount
    ) {
      queryRuntime.invalidate({ key: runtimeKey });
    }
    previousRefreshKey.current = refreshKey;
    previousLocalRefreshKey.current = localRefreshKey;
    previousWriteCount.current = writeCount;
  }, [localRefreshKey, refreshKey, runtimeKey, writeCount]);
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
