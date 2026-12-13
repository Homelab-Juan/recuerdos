/**
 * M10.6 Health device-pairing client. The pairing token is returned
 * to transient component state by the panel and never persisted by
 * this module (no storage, no URL, no analytics). Session + CSRF
 * handling is inherited from the auth client (authedFetch).
 */
import { ApiError, authedFetch } from '../auth/client';
import { isMetricKind, type MetricKind } from './metrics';

export interface DeviceStatus {
  paired: boolean;
  originSystem: string;
  slotEnrolled: boolean;
  credentialActive: boolean;
  pairedAt?: string;
  lastUsedAt?: string;
}

export interface PairingCreated {
  id: string;
  pairingToken: string;
  expiresAt: string;
}

async function readError(res: Response): Promise<ApiError> {
  let code = 'internal_error';
  let message = `request failed (HTTP ${res.status})`;
  try {
    const body = (await res.json()) as { code?: unknown; message?: unknown };
    if (typeof body.code === 'string') code = body.code;
    if (typeof body.message === 'string') message = body.message;
  } catch {
    /* keep defaults */
  }
  return new ApiError(res.status, code, message);
}

export async function fetchDeviceStatus(signal?: AbortSignal): Promise<DeviceStatus> {
  const res = await authedFetch('/api/v1/health/device', { signal });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as DeviceStatus;
}

export async function createPairingToken(): Promise<PairingCreated> {
  const res = await authedFetch('/api/v1/health/pairing-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as PairingCreated;
}

export async function revokeDevice(): Promise<void> {
  const res = await authedFetch('/api/v1/health/device', { method: 'DELETE' });
  if (!res.ok) throw await readError(res);
}

// ----------------------------------------------------------------------
// M10.9 owner-scoped reads. Every request goes through authedFetch
// (session cookie; 401 surfaces as ApiError for the caller's
// session-expired flow). No owner/household identifier is ever sent
// by the client: scoping is entirely server-side. The list read
// carries batched metric values (M10.9 additive), so history never
// needs one detail request per row.

export interface MetricValueSummary {
  kind: string;
  valueClass: string;
  presenceStatus: string;
  value: string | null;
  unit: string | null;
  normalizedValueScaled: number | null;
  normalizedUnit: string | null;
}

export interface MetricValueDetail extends MetricValueSummary {
  normalizationVersion: string;
  calculationLocation: string;
  calculatorId: string;
  decoderId: string;
}

export interface MeasurementEventSummary {
  eventId: string;
  measuredAtUtc: string | null;
  measuredLocal: string | null;
  measuredTimezone: string | null;
  measuredOffsetSeconds: number | null;
  timeBasis: string;
  derivationStatus: string;
  contractVersion: string;
  provenanceEpoch: string;
  deviceClassReported: string | null;
  ingestedAt: string;
  values: MetricValueSummary[];
}

export interface ProfileSnapshotDetail {
  disposition: string;
  ageYears: number | null;
  sexCategory: string | null;
  sexEncoding: string | null;
  heightValue: string | null;
  heightUnit: string | null;
  heightNormalizedMm: number | null;
  profileConfigStatus: string | null;
  unitPreferencesReported: string | null;
  activityLevelReported: string | null;
  athleteModeReported: string | null;
}

export interface MeasurementEventDetail extends Omit<MeasurementEventSummary, 'values'> {
  originSystem: string;
  acquiredVia: string;
  attributionStatus: string;
  normalizationVersion: string;
  derivationVersion: string;
  timestampDisagreement: boolean;
  futureAtIngest: boolean;
  epochSuspect: boolean;
  clientCreatedAt: string | null;
  extensions: unknown;
  extensionsDisposition: string;
  values: MetricValueDetail[];
  snapshot: ProfileSnapshotDetail;
  dataQualityFlags: string[];
}

export interface SeriesPoint {
  eventId: string;
  measuredAtUtc: string;
  valueScaled: number;
  originalValue: string;
  originalUnit: string | null;
}

export interface ComparabilityBucket {
  valueClass: string;
  calculationLocation: string;
  calculatorId: string;
  decoderId: string;
  originSystem: string;
  deviceClassReported: string | null;
  normalizedUnit: string | null;
  normalizationVersion: string;
  provenanceEpoch: string;
  snapshotDisposition: string;
}

export interface SeriesBucket {
  bucket: ComparabilityBucket;
  points: SeriesPoint[];
}

export interface MetricSeries {
  kind: string;
  canonicalUnit: string | null;
  buckets: SeriesBucket[];
  truncated: boolean;
  excludedNullUtcPoints: number;
}

async function authedJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await authedFetch(path, { signal });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

export async function fetchMeasurementEvents(
  opts: { limit?: number; cursor?: string | null } = {},
  signal?: AbortSignal,
): Promise<{ events: MeasurementEventSummary[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.cursor) params.set('cursor', opts.cursor);
  const qs = params.toString();
  const body = await authedJSON<{ measurementEvents: MeasurementEventSummary[]; nextCursor: string | null }>(
    `/api/v1/health/measurement-events${qs ? `?${qs}` : ''}`,
    signal,
  );
  return {
    events: (body.measurementEvents ?? []).map((e) => ({ ...e, values: e.values ?? [] })),
    nextCursor: body.nextCursor ?? null,
  };
}

export async function fetchMeasurementEventDetail(
  eventId: string,
  signal?: AbortSignal,
): Promise<MeasurementEventDetail> {
  const detail = await authedJSON<MeasurementEventDetail>(
    `/api/v1/health/measurement-events/${encodeURIComponent(eventId)}`,
    signal,
  );
  return { ...detail, values: detail.values ?? [] };
}

export async function fetchMetricSeries(
  kind: MetricKind | string,
  limit = 200,
  signal?: AbortSignal,
): Promise<MetricSeries> {
  if (!isMetricKind(kind)) {
    throw new TypeError(`unknown health metric kind: ${kind}`);
  }
  const params = new URLSearchParams({ kind, limit: String(limit) });
  const body = await authedJSON<MetricSeries>(`/api/v1/health/measurements?${params.toString()}`, signal);
  return { ...body, buckets: body.buckets ?? [] };
}
