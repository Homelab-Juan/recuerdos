import { describe, expect, it } from 'vitest';
import { NonRetriableError } from '@tanstack/offline-transactions';
import { FinanceApiError } from './api';
import {
  classifyFinanceError,
  FINANCE_MUTATION_FN_CREATE,
  FINANCE_MUTATION_FN_CREATE_TRANSFER,
  FINANCE_MUTATION_FN_UPDATE,
  FINANCE_MUTATION_FN_VOID,
  FINANCE_REGISTRY_KEY,
  FinanceNonRetriableError,
  FinanceTransientError,
  isTransientStatus,
  kindForMutationFn,
  shouldRetryFinance,
} from './outbox';
import { FINANCE_SCHEMA_VERSION } from './store';
import {
  scopedCoordinatorName,
  scopedDatabaseName,
  scopedNamespace,
  scopedOutboxDbName,
  scopedShortDatabaseName,
} from '../auth/scoped';

describe('finance stable on-device names (ADR 0011 D9)', () => {
  it('pins mutation function names and the registry key', () => {
    // Renaming any of these orphans queued outbox entries; fail loudly.
    expect(FINANCE_MUTATION_FN_CREATE).toBe('createFinanceTransaction');
    expect(FINANCE_MUTATION_FN_UPDATE).toBe('updateFinanceTransaction');
    expect(FINANCE_MUTATION_FN_VOID).toBe('voidFinanceTransaction');
    expect(FINANCE_MUTATION_FN_CREATE_TRANSFER).toBe('createFinanceTransfer');
    expect(FINANCE_REGISTRY_KEY).toBe('financeTransactions');
    // v3 (M11): credit statements + credit account fields join the
    // persisted working set; v4 (M12): commitments + occurrences
    // join it. Deliberate bumps re-sync from server projections.
    expect(FINANCE_SCHEMA_VERSION).toBe(4);
  });

  it('derives disjoint principal namespaces from the session scope', () => {
    const alice = { userId: 'user-a', householdId: 'house-1' };
    const bob = { userId: 'user-b', householdId: 'house-1' };
    expect(scopedNamespace(alice)).toBe('recuerdos-uuser-a-hhouse-1');
    expect(scopedOutboxDbName(alice)).toBe('recuerdos-uuser-a-hhouse-1-outbox');
    expect(scopedOutboxDbName(alice)).not.toBe(scopedOutboxDbName(bob));
    expect(scopedDatabaseName(alice, 'finance-v1')).not.toBe(scopedDatabaseName(bob, 'finance-v1'));
    expect(scopedCoordinatorName(alice)).not.toBe(scopedCoordinatorName(bob));
  });

  it('keeps the fallback OPFS name short enough for wa-sqlite (M9)', async () => {
    // Measured cap: 56-char names open, 64-char names fail sqlite3_open_v2.
    const alice = { userId: 'user-a', householdId: 'house-1' };
    const bob = { userId: 'user-b', householdId: 'house-1' };
    const a = await scopedShortDatabaseName(alice, 'finance-v1');
    const b = await scopedShortDatabaseName(bob, 'finance-v1');
    expect(a.length).toBeLessThanOrEqual(56);
    expect(a).toMatch(/^recuerdos-[0-9a-f]{16}-finance-v1\.sqlite$/);
    expect(a).not.toBe(b);
    expect(await scopedShortDatabaseName(alice, 'finance-v1')).toBe(a);
  });
});

describe('finance retry classification (ADR 0011 D6)', () => {
  it('treats network/408/429/5xx as transient', () => {
    for (const status of [0, 408, 429, 500, 502, 503]) {
      expect(isTransientStatus(status)).toBe(true);
      const err = classifyFinanceError(new FinanceApiError(status, 'x', 'boom'));
      expect(err).toBeInstanceOf(FinanceTransientError);
      expect(err).not.toBeInstanceOf(NonRetriableError);
      expect(shouldRetryFinance(err)).toBe(true);
    }
  });

  it('pauses (retries, never drops) on authentication expiry', () => {
    for (const status of [401, 403]) {
      expect(isTransientStatus(status)).toBe(true);
      const err = classifyFinanceError(new FinanceApiError(status, 'unauthenticated', 'authentication required'));
      expect(err).toBeInstanceOf(FinanceTransientError);
      expect(shouldRetryFinance(err)).toBe(true);
    }
  });

  it('treats 409/422/other semantic 4xx as permanent with code+details', () => {
    const cases: Array<[number, string]> = [
      [409, 'record_conflict'],
      [409, 'idempotency_key_reuse'],
      [409, 'id_conflict'],
      [409, 'invalid_state'],
      [422, 'validation_failed'],
      [404, 'not_found'],
      [400, 'invalid_body'],
    ];
    for (const [status, code] of cases) {
      const err = classifyFinanceError(
        new FinanceApiError(status, code, 'rejected', { currentRevision: 7 }),
      );
      expect(err).toBeInstanceOf(FinanceNonRetriableError);
      expect(err).toBeInstanceOf(NonRetriableError);
      if (err instanceof FinanceNonRetriableError) {
        expect(err.status).toBe(status);
        expect(err.code).toBe(code);
        expect(err.details?.currentRevision).toBe(7);
      }
      expect(shouldRetryFinance(err)).toBe(false);
    }
  });

  it('treats fetch network failures as transient', () => {
    const err = classifyFinanceError(new TypeError('Failed to fetch'));
    expect(err).toBeInstanceOf(FinanceTransientError);
    expect(shouldRetryFinance(err)).toBe(true);
  });

  it('maps mutation function names to operation kinds', () => {
    expect(kindForMutationFn(FINANCE_MUTATION_FN_CREATE)).toBe('create');
    expect(kindForMutationFn(FINANCE_MUTATION_FN_UPDATE)).toBe('update');
    expect(kindForMutationFn(FINANCE_MUTATION_FN_VOID)).toBe('void');
    expect(kindForMutationFn(FINANCE_MUTATION_FN_CREATE_TRANSFER)).toBe('transfer-create');
  });
});
