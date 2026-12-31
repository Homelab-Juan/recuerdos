import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCsrfToken, setCsrfToken } from '../auth/client';
import { connectSpeediance, publishPlan, syncTraining } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  clearCsrfToken();
});

describe('Speediance account integration API', () => {
  it('sends provisioning credentials only in the authenticated one-time POST body', async () => {
    setCsrfToken('csrf-test');
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ region: 'EU', device_type: 2, state: 'active', sync_state: 'idle' }), { status: 200 });
    }));

    const result = await connectSpeediance('athlete@example.test', 'ephemeral-password', 'EU', 2);
    expect(result?.region).toBe('EU');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/v1/training/connect');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      email: 'athlete@example.test', password: 'ephemeral-password', region: 'EU', device_type: 2, remember: false,
    });
    expect(new Headers(calls[0].init?.headers).get('X-CSRF-Token')).toBe('csrf-test');
    expect(calls[0].url).not.toContain('ephemeral-password');

    await connectSpeediance('athlete@example.test', 'ephemeral-password', 'Global', 1, true);
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      email: 'athlete@example.test', password: 'ephemeral-password', region: 'Global', device_type: 1, remember: true,
    });
  });

  it('uses explicit sync windows and explicit publish revision confirmation', async () => {
    setCsrfToken('csrf-test');
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/sync')) {
        return new Response(JSON.stringify({ imported: 1, updated: 0, replayed: 0, details: 1 }), { status: 200 });
      }
      return new Response(JSON.stringify({ template_code: 'tpl-1', revision: 3 }), { status: 200 });
    }));
    await syncTraining(3650);
    await publishPlan('123e4567-e89b-42d3-a456-426614174000', '2027-01-10', 3);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ days: 3650 });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ date: '2027-01-10', expected_revision: 3, authorize: true });
  });
});
