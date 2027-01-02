import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError } from '../auth/client';
import {
  fetchDeviceStatus,
  fetchMeasurementEventDetail,
  fetchMeasurementEvents,
  fetchMetricSeries,
  type DeviceStatus,
  type MeasurementEventDetail,
  type MeasurementEventSummary,
  type MetricSeries,
} from './api';
import {
  METRIC_REGISTRY,
  PROMINENT_COMPOSITION,
  formatMetricScaled,
  formatScaledDiff,
  type MetricKind,
} from './metrics';
import { countPoints, latestPoint, previousPointOverall, sortEventsNewestFirst } from './series';

/**
 * Shared health data provider (redesign task 04, D6b).
 *
 * Owns the dashboard data load formerly inlined in HealthPanel:
 * device status + weight series + latest events (hard failures),
 * then per-kind composition series (supplementary failures degrade
 * one metric only). Abort/stale semantics are preserved exactly:
 * a superseded or aborted load never surfaces its error or overwrites
 * newer state, `ready` flips after the first settled load so later
 * Refreshes keep the panel mounted, and any 401 routes to the
 * session-expired flow. Characterization evidence: health e2e green
 * before and after this move with no spec changes.
 *
 * Pages (tasks 15+) consume via useHealthDataContext(); a page must
 * not mount its own fetches for data exposed here.
 */

export const ALL_KINDS: MetricKind[] = [
  'weight', 'impedance', 'body_fat_percent', 'water_percent', 'muscle_percent',
  'protein_percent', 'bone_mass', 'lean_body_mass', 'basal_metabolic_rate',
  'visceral_fat_index', 'metabolic_age',
];

export function is401(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401;
}

export function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'That request could not be completed. Check your connection and try again.';
}

export function eventValue(ev: MeasurementEventSummary, kind: string) {
  return ev.values.find((v) => v.kind === kind) ?? null;
}

export interface HealthData {
  loading: boolean;
  ready: boolean;
  error: string | null;
  device: DeviceStatus | null;
  deviceUnknown: boolean;
  events: MeasurementEventSummary[];
  weightSeries: MetricSeries | null;
  compSeries: Partial<Record<MetricKind, MetricSeries>>;
  compFailedKinds: MetricKind[];
  refresh: (signal?: AbortSignal) => Promise<void>;
  latestW: ReturnType<typeof latestPoint>;
  prevW: ReturnType<typeof previousPointOverall>;
  latestEvent: MeasurementEventSummary | null;
  hasMeasurements: boolean;
  nullUtcWeightCount: number;
  eventsHaveComposition: boolean;
  prominentCards: { kind: MetricKind; def: (typeof METRIC_REGISTRY)[MetricKind]; series: MetricSeries; latest: NonNullable<ReturnType<typeof latestPoint>> }[];
  secondaryWithData: MetricKind[];
  anyComposition: boolean;
  compKindsWithData: MetricKind[];
  latestWeightExact: string | null;
  diffText: string | null;
  /** Selected trend metric (lifted in task 15 so Summary "Trend"
   *  links can preselect the Trends page without route params). */
  trendKind: MetricKind;
  setTrendKind: (kind: MetricKind) => void;
  /** Pagination cursor for measurement-event history (task 17). */
  eventsNextCursor: string | null;
  loadMoreEvents: () => Promise<void>;
}

/**
 * Shared measurement-detail fetch (task 17): selection-only fetch
 * (never N+1 for lists), 401 → session-expired, 404 → honest
 * unavailable message. Used by Summary, Measurements and the
 * interim legacy panel.
 */
export function useMeasurementDetail(
  selectedId: string | null,
  onSessionExpired: (reason: string) => void,
): {
  detail: MeasurementEventDetail | null;
  detailLoading: boolean;
  detailError: string | null;
} {
  const [detail, setDetail] = useState<MeasurementEventDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    void fetchMeasurementEventDetail(selectedId)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (is401(e)) {
          onSessionExpired('Your session has expired or was revoked. Please log in again.');
        } else if (e instanceof ApiError && e.status === 404) {
          setDetailError('This measurement is no longer available.');
        } else {
          setDetailError(errMessage(e));
        }
      })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, onSessionExpired]);

  return { detail, detailLoading, detailError };
}

export function useHealthData({
  onSessionExpired,
}: {
  onSessionExpired: (reason: string) => void;
}): HealthData {
  const [loading, setLoading] = useState(true);
  // True after the first load settles: later Refreshes keep the panel
  // (and the embedded device-settings pairing token) mounted.
  const [ready, setReady] = useState(false);
  const [compFailedKinds, setCompFailedKinds] = useState<MetricKind[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [deviceUnknown, setDeviceUnknown] = useState(false);
  const [events, setEvents] = useState<MeasurementEventSummary[]>([]);
  const [weightSeries, setWeightSeries] = useState<MetricSeries | null>(null);
  const [compSeries, setCompSeries] = useState<Partial<Record<MetricKind, MetricSeries>>>({});
  const [trendKind, setTrendKind] = useState<MetricKind>('weight');
  const [eventsNextCursor, setEventsNextCursor] = useState<string | null>(null);

  const loadOnce = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const [devRes, weightRes, eventsRes] = await Promise.allSettled([
          fetchDeviceStatus(signal),
          fetchMetricSeries('weight', 200, signal),
          fetchMeasurementEvents({ limit: 20 }, signal),
        ]);
        for (const r of [devRes, weightRes, eventsRes]) {
          if (r.status === 'rejected' && is401(r.reason)) {
            onSessionExpired('Your session has expired or was revoked. Please log in again.');
            return;
          }
        }
        if (devRes.status === 'fulfilled') {
          setDevice(devRes.value);
          setDeviceUnknown(false);
        } else if (!signal?.aborted) {
          // Device summary is supplementary, but never claim "not paired"
          // when the status fetch itself failed.
          setDevice(null);
          setDeviceUnknown(true);
        }
        if (weightRes.status === 'fulfilled') setWeightSeries(weightRes.value);
        if (eventsRes.status === 'fulfilled') {
          setEvents(sortEventsNewestFirst(eventsRes.value.events));
          setEventsNextCursor(eventsRes.value.nextCursor);
        }
        const hardFailure = weightRes.status === 'rejected' || eventsRes.status === 'rejected';
        if (hardFailure && !signal?.aborted) {
          const reason = weightRes.status === 'rejected' ? weightRes.reason : eventsRes.status === 'rejected' ? eventsRes.reason : null;
          setError(reason ? errMessage(reason) : 'Health data could not be loaded.');
        }
        // Composition series are supplementary: a failure for one kind
        // degrades that metric only, never the weight dashboard.
        const kinds = ALL_KINDS.filter((k) => k !== 'weight');
        const results = await Promise.allSettled(kinds.map((k) => fetchMetricSeries(k, 200, signal)));
        const expired = results.find((r) => r.status === 'rejected' && is401(r.reason));
        if (expired) {
          onSessionExpired('Your session has expired or was revoked. Please log in again.');
          return;
        }
        // Replace (never merge) so a kind that fails on Refresh cannot
        // silently keep presenting stale series as current.
        const nextSeries: Partial<Record<MetricKind, MetricSeries>> = {};
        const failed: MetricKind[] = [];
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') nextSeries[kinds[i]] = r.value;
          else failed.push(kinds[i]);
        });
        setCompSeries(nextSeries);
        setCompFailedKinds(failed);
      } catch (e) {
        if (!signal?.aborted) setError(errMessage(e));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setReady(true);
        }
      }
    },
    [onSessionExpired],
  );

  // In-flight dedupe: the initial mount load, page-mount refreshes
  // and visibility refetches often coincide; concurrent loads would
  // race setState with identical sources (wasteful, flickery).
  const inFlightRef = useRef<Promise<void> | null>(null);
  const load = useCallback(
    (signal?: AbortSignal) => {
      if (inFlightRef.current) return inFlightRef.current;
      const run = loadOnce(signal);
      inFlightRef.current = run;
      void run.finally(() => {
        if (inFlightRef.current === run) inFlightRef.current = null;
      });
      return run;
    },
    [loadOnce],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Refetch when the PWA becomes visible/focused again: weigh-ins
  // uploaded by the scale app (or synced in another tab/session)
  // must appear without a full page reload.
  useEffect(() => {
    const refetch = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', refetch);
    window.addEventListener('focus', refetch);
    return () => {
      document.removeEventListener('visibilitychange', refetch);
      window.removeEventListener('focus', refetch);
    };
  }, [load]);

  const loadMoreEvents = useCallback(async () => {
    if (!eventsNextCursor) return;
    try {
      const res = await fetchMeasurementEvents({ limit: 20, cursor: eventsNextCursor });
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.eventId));
        return sortEventsNewestFirst([...prev, ...res.events.filter((e) => !seen.has(e.eventId))]);
      });
      setEventsNextCursor(res.nextCursor);
    } catch (e) {
      if (is401(e)) {
        onSessionExpired('Your session has expired or was revoked. Please log in again.');
      }
    }
  }, [eventsNextCursor, onSessionExpired]);

  const latestW = useMemo(
    () => (weightSeries ? latestPoint(weightSeries.buckets) : null),
    [weightSeries],
  );
  const prevW = useMemo(
    // Weight is direct: comparable across providers, so the
    // previous point may come from another bucket (joined line).
    () => (weightSeries && latestW ? previousPointOverall(weightSeries.buckets, latestW) : null),
    [weightSeries, latestW],
  );
  const latestEvent = useMemo(
    () => (latestW ? events.find((e) => e.eventId === latestW.point.eventId) ?? null : null),
    [events, latestW],
  );
  const hasMeasurements = events.length > 0 || countPoints(weightSeries) > 0;
  // Series exclude NULL-UTC points by contract; surface that wherever
  // a "latest" or trend claim is made from series data.
  const nullUtcWeightCount = weightSeries?.excludedNullUtcPoints ?? 0;
  const eventsHaveComposition = useMemo(
    () =>
      events.some((ev) =>
        ALL_KINDS.some(
          (k) => k !== 'weight' && k !== 'impedance' && eventValue(ev, k)?.presenceStatus === 'reported',
        ),
      ),
    [events],
  );

  const prominentCards = useMemo(
    () =>
      PROMINENT_COMPOSITION.flatMap((kind) => {
        const series = compSeries[kind];
        const latest = series ? latestPoint(series.buckets) : null;
        return latest ? [{ kind, def: METRIC_REGISTRY[kind], series: series!, latest }] : [];
      }),
    [compSeries],
  );
  const secondaryWithData = useMemo(
    () =>
      ALL_KINDS.filter(
        (k) => k !== 'weight' && !PROMINENT_COMPOSITION.includes(k) && countPoints(compSeries[k]) > 0,
      ),
    [compSeries],
  );
  const anyComposition = prominentCards.length > 0 || secondaryWithData.length > 0;
  const compKindsWithData = useMemo(
    () => ALL_KINDS.filter((k) => k !== 'weight' && countPoints(compSeries[k]) > 0),
    [compSeries],
  );

  const weightDef = METRIC_REGISTRY.weight;
  const latestWeightExact = latestW
    ? formatMetricScaled(weightDef, latestW.point.valueScaled, latestW.point.originalValue)
    : null;
  const diffText =
    latestW && prevW
      ? formatScaledDiff(latestW.point.valueScaled, prevW.point.valueScaled, weightDef.scale)
      : null;

  return {
    loading,
    ready,
    error,
    device,
    deviceUnknown,
    events,
    weightSeries,
    compSeries,
    compFailedKinds,
    refresh: load,
    latestW,
    prevW,
    latestEvent,
    hasMeasurements,
    nullUtcWeightCount,
    eventsHaveComposition,
    prominentCards,
    secondaryWithData,
    anyComposition,
    compKindsWithData,
    latestWeightExact,
    diffText,
    trendKind,
    setTrendKind,
    eventsNextCursor,
    loadMoreEvents,
  };
}

const HealthDataContext = createContext<HealthData | null>(null);

export function HealthDataProvider({
  onSessionExpired,
  children,
}: {
  onSessionExpired: (reason: string) => void;
  children: ReactNode;
}) {
  const data = useHealthData({ onSessionExpired });
  return <HealthDataContext.Provider value={data}>{children}</HealthDataContext.Provider>;
}

export function useHealthDataContext(): HealthData {
  const ctx = useContext(HealthDataContext);
  if (!ctx) throw new Error('useHealthDataContext must be used within HealthDataProvider');
  return ctx;
}
