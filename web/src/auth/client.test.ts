import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authedFetch,
  clearCsrfToken,
  fetchSession,
  getCsrfToken,
  login,
  setCsrfToken,
} from './client';
import { scopedDatabaseName, scopedNamespace, scopedOutboxDbName } from './scoped';

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearCsrfToken();
});

const sessionBody = {
  authenticated: true,
  user: { id: 'u1', loginName: 'owner1' },
  household: { id: 'h1', name: 'Home', role: 'owner' },
  csrfToken: 'csrf-abc',
};

describe('auth client', () => {
  it('stores the CSRF token in memory only, never in web storage', async () => {
    const ls = fakeStorage();
    const ss = fakeStorage();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', ss);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sessionBody), { status: 200 })),
    );
    const state = await login('owner1', 'password-12345');
    expect(state.authenticated).toBe(true);
    expect(getCsrfToken()).toBe('csrf-abc');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('fetchSession reports unauthenticated on 401 and clears the token', async () => {
    setCsrfToken('stale');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ authenticated: false }), { status: 401 }),
      ),
    );
    await expect(fetchSession()).resolves.toEqual({ authenticated: false, pocDevMode: false });
    expect(getCsrfToken()).toBeNull();
  });

  it('authedFetch sends the CSRF header and retries once after csrf_invalid', async () => {
    setCsrfToken('old-token');
    const seen: Array<Record<string, string>> = [];
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls += 1;
        const headers = new Headers(init?.headers);
        seen.push(Object.fromEntries(headers.entries()));
        if (calls === 1) {
          return new Response(JSON.stringify({ code: 'csrf_invalid', message: 'bad' }), {
            status: 403,
          });
        }
        if (calls === 2) {
          // csrf rotation fetch
          return new Response(JSON.stringify({ csrfToken: 'new-token' }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const res = await authedFetch('/api/v1/household/invitations', { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(seen[0]?.['x-csrf-token']).toBe('old-token');
    expect(seen[2]?.['x-csrf-token']).toBe('new-token');
    expect(getCsrfToken()).toBe('new-token');
  });

  it('authedFetch clears the token on 401 when the session is really gone', async () => {
    setCsrfToken('tok');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 })),
    );
    const res = await authedFetch('/api/v1/me');
    expect(res.status).toBe(401);
    expect(getCsrfToken()).toBeNull();
  });

  it('authedFetch recovers once from a 401 when the cookie was rotated mid-flight', async () => {
    setCsrfToken('old-csrf');
    let calls = 0;
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls += 1;
        seen.push(url);
        if (calls === 1) return new Response('{}', { status: 401 });
        if (url === '/api/v1/auth/session') {
          return new Response(JSON.stringify({ ...sessionBody, csrfToken: 'fresh-csrf' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const res = await authedFetch('/api/v1/me');
    expect(res.status).toBe(200);
    expect(seen).toEqual(['/api/v1/me', '/api/v1/auth/session', '/api/v1/me']);
    expect(getCsrfToken()).toBe('fresh-csrf');
  });
});

describe('principal-scoped namespaces', () => {
  it('differ per user and per household, and are stable', () => {
    const a = { userId: 'u1', householdId: 'h1' };
    expect(scopedNamespace(a)).toBe(scopedNamespace({ userId: 'u1', householdId: 'h1' }));
    expect(scopedNamespace(a)).not.toBe(scopedNamespace({ userId: 'u2', householdId: 'h1' }));
    expect(scopedNamespace(a)).not.toBe(scopedNamespace({ userId: 'u1', householdId: 'h2' }));
    expect(scopedDatabaseName(a, 'notes')).toContain('notes.sqlite');
    expect(scopedOutboxDbName(a)).toContain('outbox');
  });

  it('rejects unsafe ids', () => {
    expect(() => scopedNamespace({ userId: '../evil', householdId: 'h1' })).toThrow();
  });
});
