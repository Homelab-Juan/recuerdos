import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHealth } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchHealth', () => {
  it('reports ok with the server status string', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 })),
    );
    await expect(fetchHealth()).resolves.toEqual({ kind: 'ok', status: 'ok' });
  });

  it('reports an error on a non-200 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 503 })),
    );
    const result = await fetchHealth();
    expect(result.kind).toBe('error');
  });

  it('reports an error when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('failed to fetch');
      }),
    );
    const result = await fetchHealth();
    expect(result.kind).toBe('error');
  });
});
