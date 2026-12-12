/** Minimal API helpers for the bootstrap skeleton. No caching here:
 *  collection-backed data belongs in TanStack DB (added in slice 2). */

export type HealthState =
  | { kind: 'loading' }
  | { kind: 'ok'; status: string }
  | { kind: 'error'; message: string };

export async function fetchHealth(signal?: AbortSignal): Promise<HealthState> {
  try {
    const response = await fetch('/api/v1/healthz', { signal });
    if (!response.ok) {
      return { kind: 'error', message: `health endpoint returned HTTP ${response.status}` };
    }
    const body = (await response.json()) as { status?: unknown };
    if (typeof body.status !== 'string') {
      return { kind: 'error', message: 'health endpoint returned an unexpected body' };
    }
    return { kind: 'ok', status: body.status };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { kind: 'loading' };
    }
    return { kind: 'error', message: 'health endpoint unreachable' };
  }
}
