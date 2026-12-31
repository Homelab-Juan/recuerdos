/**
 * M6 authentication client. Security invariants:
 * - The session lives only in the HttpOnly cookie (JS never sees it).
 * - The CSRF token lives only in this module's memory: never in
 *   localStorage/sessionStorage, TanStack collections, OPFS, or the
 *   offline outbox. A reload re-obtains one via GET /auth/csrf.
 * - Identity is whatever the server session says; no user IDs or
 *   principal names are sent by the client for authorization decisions.
 */

export interface AuthUser {
  id: string;
  loginName: string;
}

export interface AuthHousehold {
  id: string;
  name: string;
  role: 'owner' | 'member';
}

export interface SessionState {
  authenticated: boolean;
  user?: AuthUser;
  household?: AuthHousehold;
  csrfToken?: string;
  pocDevMode?: boolean;
}

export interface Member {
  id: string;
  userId: string;
  loginName: string;
  role: 'owner' | 'member';
  state: 'active' | 'revoked';
  createdAt: string;
  revokedAt?: string | null;
}

export interface Invitation {
  id: string;
  state: 'pending' | 'redeemed' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
  redeemedAt?: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let csrfTokenMemory: string | null = null;

export function getCsrfToken(): string | null {
  return csrfTokenMemory;
}

export function setCsrfToken(token: string | null): void {
  csrfTokenMemory = token;
}

export function clearCsrfToken(): void {
  csrfTokenMemory = null;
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

function storeCsrfFromSession(state: SessionState): SessionState {
  if (state.csrfToken) csrfTokenMemory = state.csrfToken;
  return state;
}

/** GET /auth/session — 401 means "not logged in", not an error to throw. */
export async function fetchSession(signal?: AbortSignal): Promise<SessionState> {
  const res = await fetch('/api/v1/auth/session', { signal });
  if (res.status === 401) {
    let pocDevMode = false;
    try {
      const body = (await res.json()) as { pocDevMode?: unknown };
      pocDevMode = body.pocDevMode === true;
    } catch {
      /* ignore */
    }
    clearCsrfToken();
    return { authenticated: false, pocDevMode };
  }
  if (!res.ok) throw await readError(res);
  return storeCsrfFromSession((await res.json()) as SessionState);
}

/** Rotates and returns a fresh CSRF token for the current session. */
export async function refreshCsrf(): Promise<string> {
  const res = await fetch('/api/v1/auth/csrf');
  if (res.status === 401) {
    clearCsrfToken();
    throw new ApiError(401, 'unauthenticated', 'authentication required');
  }
  if (!res.ok) throw await readError(res);
  const body = (await res.json()) as { csrfToken: string };
  csrfTokenMemory = body.csrfToken;
  return body.csrfToken;
}

export async function login(loginName: string, password: string): Promise<SessionState> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginName, password }),
  });
  if (!res.ok) throw await readError(res);
  return storeCsrfFromSession((await res.json()) as SessionState);
}

export async function logout(): Promise<void> {
  try {
    await authedFetch('/api/v1/auth/logout', { method: 'POST' });
  } finally {
    clearCsrfToken();
  }
}

/**
 * Fetch helper for authenticated endpoints. Adds the CSRF header on
 * unsafe methods, refreshes+retries once on csrf_invalid, and clears
 * the in-memory token on 401 (callers turn that into the login screen).
 */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const attempt = async (): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (method !== 'GET' && method !== 'HEAD' && csrfTokenMemory) {
      headers.set('X-CSRF-Token', csrfTokenMemory);
    }
    return fetch(path, { ...init, method, headers });
  };
  let res = await attempt();
  if (res.status === 403) {
    // Possibly a stale token (another tab rotated it): refresh once.
    try {
      const body = await res.clone().json();
      if ((body as { code?: unknown }).code === 'csrf_invalid') {
        await refreshCsrf();
        res = await attempt();
      }
    } catch {
      /* not a csrf error we can recover from; surface original */
    }
  }
  if (res.status === 401 && !path.startsWith('/api/v1/auth/')) {
    // A concurrent request or tab may have rotated the session cookie while
    // this request was in flight carrying the previous one. Re-check the
    // server session once using the browser's current cookie and retry.
    try {
      const check = await fetch('/api/v1/auth/session');
      if (check.ok) {
        const state = (await check.json()) as SessionState;
        if (state.authenticated) {
          storeCsrfFromSession(state);
          res = await attempt();
        }
      }
    } catch {
      /* recovery is best-effort; fall through and surface the 401 */
    }
  }
  if (res.status === 401) clearCsrfToken();
  return res;
}

async function authedJSON<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authedFetch(path, init);
  if (res.status === 401) throw new ApiError(401, 'unauthenticated', 'authentication required');
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

export async function fetchMembers(): Promise<Member[]> {
  const body = await authedJSON<{ members: Member[] }>('/api/v1/household/members');
  return body.members;
}

export async function fetchHousehold(): Promise<{ id: string; name: string; yourRole: string }> {
  return authedJSON('/api/v1/household');
}

export async function fetchInvitations(): Promise<Invitation[]> {
  const body = await authedJSON<{ invitations: Invitation[] }>('/api/v1/household/invitations');
  return body.invitations;
}

export async function createInvitation(): Promise<{ id: string; token: string; expiresAt: string }> {
  return authedJSON('/api/v1/household/invitations', { method: 'POST', body: '{}' });
}

export async function revokeInvitation(id: string): Promise<void> {
  await authedJSON(`/api/v1/household/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function revokeMember(id: string): Promise<void> {
  await authedJSON(`/api/v1/household/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function issueRecovery(id: string): Promise<{ token: string; expiresAt: string }> {
  return authedJSON(`/api/v1/household/members/${encodeURIComponent(id)}/recovery`, {
    method: 'POST',
    body: '{}',
  });
}

export async function acceptInvitation(input: {
  token: string;
  loginName?: string;
  password?: string;
}): Promise<SessionState> {
  const res = await fetch('/api/v1/invitations/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await readError(res);
  return storeCsrfFromSession((await res.json()) as SessionState);
}

export async function redeemRecovery(token: string, newPassword: string): Promise<SessionState> {
  const res = await fetch('/api/v1/auth/recovery/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, newPassword }),
  });
  if (!res.ok) throw await readError(res);
  return storeCsrfFromSession((await res.json()) as SessionState);
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<SessionState> {
  const res = await authedFetch('/api/v1/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  if (!res.ok) throw await readError(res);
  return storeCsrfFromSession((await res.json()) as SessionState);
}
