import { NonRetriableError } from '@tanstack/offline-transactions';

/** Error carrying the HTTP status so retry policy can inspect it. */
export class PocHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PocHttpError';
    this.status = status;
  }
}

/**
 * Retry classification for the PoC notes endpoint (deliberately stricter
 * than the generic TanStack example):
 * - 409 (idempotency-key reuse / note-id conflict) and 422 (validation)
 *   are permanent: retrying can never succeed.
 * - 408, 429 and 5xx are transient: keep the outbox entry and retry.
 * - Other 4xx (400/401/404...) are treated as permanent for this
 *   demonstrator contract until a real API contract says otherwise.
 */
export function isNonRetriableStatus(status: number): boolean {
  if (status === 409 || status === 422) return true;
  if (status === 408 || status === 429) return false;
  if (status >= 500) return false;
  return status >= 400;
}

export function toMutationError(status: number): Error {
  if (isNonRetriableStatus(status)) {
    return new NonRetriableError(`PoC server permanently rejected the note (HTTP ${status})`);
  }
  return new PocHttpError(status, `PoC server transient failure (HTTP ${status})`);
}
