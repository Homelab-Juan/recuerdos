import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCsrfToken, setCsrfToken } from '../auth/client';
import { createPairingToken, fetchDeviceStatus, revokeDevice } from './api';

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
