/**
 * M10.6 Health device-pairing client. The pairing token is returned
 * to transient component state by the panel and never persisted by
 * this module (no storage, no URL, no analytics). Session + CSRF
 * handling is inherited from the auth client (authedFetch).
 */
import { ApiError, authedFetch } from '../auth/client';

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
