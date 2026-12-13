import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCsrfToken, setCsrfToken } from '../auth/client';
import {
  createPairingToken,
  fetchDeviceStatus,
  fetchMeasurementEventDetail,
  fetchMeasurementEvents,
  fetchMetricSeries,
  revokeDevice,
} from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  clearCsrfToken();
});

interface Captured {
  url: string;
  init?: RequestInit;
}

function stubFetch(handler: (url: string) => Response): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return handler(url);
    }),
  );
  return calls;
}

describe('health device api', () => {
  it('fetches device status from the session endpoint', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            paired: true,
            originSystem: 'okok',
            slotEnrolled: true,
            credentialActive: true,
          }),
          { status: 200 },
        ),
    );
    const status = await fetchDeviceStatus();
    expect(status.paired).toBe(true);
    expect(calls[0].url).toBe('/api/v1/health/device');
    expect(calls[0].init?.method ?? 'GET').toBe('GET');
  });

  it('creates a pairing token with the CSRF header (authedFetch)', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            pairingToken: 'hpair_test',
            expiresAt: '2026-01-15T12:10:00Z',
          }),
          { status: 201 },
        ),
    );
    const created = await createPairingToken();
    expect(created.pairingToken).toBe('hpair_test');
    expect(calls[0].url).toBe('/api/v1/health/pairing-tokens');
    expect(calls[0].init?.method).toBe('POST');
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
  });

  it('revokes the device with DELETE', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(() => new Response(JSON.stringify({ paired: false }), { status: 200 }));
    await revokeDevice();
    expect(calls[0].url).toBe('/api/v1/health/device');
    expect(calls[0].init?.method).toBe('DELETE');
  });

  it('surfaces API errors with status and code', async () => {
    setCsrfToken('csrf-1');
    stubFetch(() => new Response(JSON.stringify({ code: 'rate_limited', message: 'slow down' }), { status: 429 }));
    await expect(createPairingToken()).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
  });
});

describe('health read api (M10.9)', () => {
  it('lists events with limit+cursor and defaults missing values to []', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            measurementEvents: [
              { eventId: 'ev-1', measuredAtUtc: '2026-01-15T07:30:00Z', values: [{ kind: 'weight', valueClass: 'direct', presenceStatus: 'reported', value: '82.340', unit: 'kg', normalizedValueScaled: 82340, normalizedUnit: 'kg' }] },
              { eventId: 'ev-2', measuredAtUtc: null },
            ],
            nextCursor: 'cur+/=',
          }),
          { status: 200 },
        ),
    );
    const page = await fetchMeasurementEvents({ limit: 20, cursor: 'abc' });
    expect(calls[0].url).toBe('/api/v1/health/measurement-events?limit=20&cursor=abc');
    expect(page.nextCursor).toBe('cur+/=');
    expect(page.events[0].values[0].value).toBe('82.340');
    expect(page.events[1].values).toEqual([]);
  });

  it('fetches one event detail by encoded id', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            eventId: 'ev/1', measuredAtUtc: '2026-01-15T07:30:00Z', values: [],
            snapshot: { disposition: 'missing' }, dataQualityFlags: [],
          }),
          { status: 200 },
        ),
    );
    const detail = await fetchMeasurementEventDetail('ev/1');
    expect(calls[0].url).toBe('/api/v1/health/measurement-events/ev%2F1');
    expect(detail.eventId).toBe('ev/1');
  });

  it('fetches a metric series and rejects unknown kinds without fetching', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            kind: 'weight', canonicalUnit: 'kg',
            buckets: [{ bucket: { valueClass: 'direct' }, points: [{ eventId: 'ev-1', measuredAtUtc: '2026-01-15T07:30:00Z', valueScaled: 82340, originalValue: '82.340', originalUnit: 'kg' }] }],
            truncated: false, excludedNullUtcPoints: 0,
          }),
          { status: 200 },
        ),
    );
    const series = await fetchMetricSeries('weight', 200);
    expect(calls[0].url).toBe('/api/v1/health/measurements?kind=weight&limit=200');
    expect(series.buckets[0].points[0].valueScaled).toBe(82340);
    await expect(fetchMetricSeries('blood_pressure')).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(1);
  });

  it('surfaces 401s for the session-expired flow and never sends owner ids', async () => {
    setCsrfToken('csrf-1');
    const calls = stubFetch(
      () => new Response(JSON.stringify({ code: 'unauthenticated', message: 'authentication required' }), { status: 401 }),
    );
    await expect(fetchMeasurementEvents()).rejects.toMatchObject({ status: 401, code: 'unauthenticated' });
    expect(calls[0].url).not.toContain('owner');
    expect(calls[0].url).not.toContain('household');
  });
});
