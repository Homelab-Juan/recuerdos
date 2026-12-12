/**
 * Finance offline outbox (M9, ADR 0011): stable mutation-function
 * names, retry classification, and failure records for the
 * principal-scoped IndexedDB outbox (separate from the OPFS
 * collection store — ADR 0003).
 *
 * The executor is `@tanstack/offline-transactions` 1.2.1. Verified
 * against its shipped declarations/implementation:
 * - `createOfflineAction({ mutationFnName, onMutate })` applies the
 *   optimistic collection change and persists the outbox entry with a
 *   stable idempotency key (retries/restarts keep it).
 * - When the executor is not the leader (`isOfflineEnabled` false) it
 *   silently falls back to a NON-durable optimistic action — finance
 *   queue methods therefore refuse to run unless leader+storage are
 *   confirmed, and never claim durability from that fallback.
 * - Permanent rejections are thrown as `NonRetriableError` subclasses
 *   (the executor then removes the entry and rolls back the optimistic
 *   change); transient failures are plain errors the executor retries
 *   with its persisted backoff. The `shouldRetry` hook mirrors the
 *   same classification explicitly (the executor's *default* policy
 *   sniffs digits in error messages — not relied on here).
 */
import { NonRetriableError } from '@tanstack/offline-transactions';
import { FinanceApiError, type FinanceTransaction } from './api';

/** Executor collection registry key (stable on-device contract). */
export const FINANCE_REGISTRY_KEY = 'financeTransactions';
/** Stable offline mutation function names (renaming orphans outbox entries). */
export const FINANCE_MUTATION_FN_CREATE = 'createFinanceTransaction';
export const FINANCE_MUTATION_FN_UPDATE = 'updateFinanceTransaction';
export const FINANCE_MUTATION_FN_VOID = 'voidFinanceTransaction';
export const FINANCE_MUTATION_FN_CREATE_TRANSFER = 'createFinanceTransfer';

export type FinanceOpKind = 'create' | 'update' | 'void' | 'transfer-create';

export function kindForMutationFn(name: string): FinanceOpKind {
  switch (name) {
    case FINANCE_MUTATION_FN_CREATE:
      return 'create';
    case FINANCE_MUTATION_FN_UPDATE:
      return 'update';
    case FINANCE_MUTATION_FN_VOID:
      return 'void';
    case FINANCE_MUTATION_FN_CREATE_TRANSFER:
      return 'transfer-create';
    default:
      return 'create';
  }
}

export const KIND_LABELS: Record<FinanceOpKind, string> = {
  create: 'New transaction',
  update: 'Edited transaction',
  void: 'Voided transaction',
  'transfer-create': 'Transfer',
};

/** Permanent server rejection: entry is terminal, surfaced, never retried. */
export class FinanceNonRetriableError extends NonRetriableError {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'FinanceNonRetriableError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Transient (or auth-paused) failure: entry kept, retried with same key. */
export class FinanceTransientError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'FinanceTransientError';
    this.status = status;
  }
}

/**
 * Retry classification (ADR 0011 D6):
 * - transient: network errors, 408, 429, 5xx → retry with same key.
 * - auth pause: 401/403 → retryable pause (entry kept; delivery only
 *   resumes under a fresh session for the same principal — the
 *   executor is disposed on principal change, see store.ts).
 * - permanent: 409, 422 and other semantic 4xx → NonRetriableError.
 */
export function isTransientStatus(status: number): boolean {
  return status === 0 || status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

export function classifyFinanceError(error: unknown): Error {
  if (error instanceof FinanceApiError) {
    if (isTransientStatus(error.status)) {
      const authPaused = error.status === 401 || error.status === 403;
      return new FinanceTransientError(
        error.status,
        authPaused ? 'authentication required — will retry after sign-in' : 'transient server failure — will retry',
      );
    }
    return new FinanceNonRetriableError(error.status, error.code, error.message, error.details);
  }
  if (error instanceof NonRetriableError) return error;
  // Network failures surface as TypeError from fetch; anything else is
  // treated as transient rather than silently dropping a money operation.
  return new FinanceTransientError(0, 'network unreachable — will retry');
}

export function shouldRetryFinance(error: Error): boolean | undefined {
  if (error instanceof FinanceNonRetriableError) return false;
  if (error instanceof FinanceTransientError) return true;
  return undefined;
}

/** A permanently rejected operation, retained for explicit resolution. */
export interface FinanceFailureRecord {
  /** Offline transaction id. */
  id: string;
  kind: FinanceOpKind;
  mutationFnName: string;
  recordIds: string[];
  status: number;
  code: string;
  message: string;
  currentRevision?: number;
  /** Optimistic rows the user intended (modified side of the mutations). */
  intended: FinanceTransaction[];
  at: string;
}

/** Summary of one queued outbox entry (for pending UI + logout policy). */
export interface FinancePendingOp {
  id: string;
  kind: FinanceOpKind;
  mutationFnName: string;
  recordIds: string[];
  createdAt: string;
}
