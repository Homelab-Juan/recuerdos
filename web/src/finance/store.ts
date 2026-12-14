/**
 * Finance TanStack DB collections + durable offline outbox (M9,
 * ADR 0011). Architecture mirrors the slice-2 PoC
 * (web/src/poc/store.ts) with production principal scopes
 * (web/src/auth/scoped.ts):
 *
 * - One OPFS SQLite database per principal (scopedDatabaseName),
 *   BrowserCollectionCoordinator for multi-tab coordination.
 * - Collections are READ-MIRRORED from the server's authorized
 *   projections: the server returns only rows the caller may see, so
 *   a principal's persisted rows never contain another member's
 *   private data. Client-side filtering in the panel is presentation
 *   only — never authorization.
 * - Money-movement mutations (create/edit/void/transfer) go through
 *   the principal-scoped IndexedDB outbox
 *   (`@tanstack/offline-transactions`, scopedOutboxDbName) with
 *   stable idempotency keys; account/taxonomy administration stays
 *   online-only direct API (panel).
 *
 * Collection IDs and schema versions are part of the durable format:
 * renaming orphans stored rows, so they stay stable across releases.
 */
import { createCollection, type Collection } from '@tanstack/db';
import { queryCollectionOptions } from '@tanstack/query-db-collection';
import {
  BrowserCollectionCoordinator,
  createBrowserWASQLitePersistence,
  openBrowserWASQLiteOPFSDatabase,
  persistedCollectionOptions,
} from '@tanstack/browser-db-sqlite-persistence';
import { QueryClient } from '@tanstack/query-core';
import {
  startOfflineExecutor,
  type OfflineExecutor,
  type OfflineTransaction,
} from '@tanstack/offline-transactions';
import type { PrincipalScope } from '../auth/scoped';
import {
  scopedCoordinatorName,
  scopedDatabaseName,
  scopedOutboxDbName,
  scopedQueryKey,
  scopedShortDatabaseName,
} from '../auth/scoped';
import { createIdbStorageAdapter } from '../poc/idbStorage';
import {
  createTransfer,
  createTransaction,
  updateTransaction,
  voidTransaction,
  FinanceApiError,
  listAccounts,
  listCategories,
  listCommitments,
  listCreditStatements,
  listOccurrences,
  listPayees,
  listTransactions,
  reconcileCredit as apiReconcileCredit,
  type FinanceAccount,
  type FinanceCategory,
  type FinanceCommitment,
  type FinanceCreditStatement,
  type FinanceOccurrence,
  type FinancePayee,
  type FinanceTransaction,
} from './api';
import {
  classifyFinanceError,
  FINANCE_MUTATION_FN_CREATE,
  FINANCE_MUTATION_FN_CREATE_TRANSFER,
  FINANCE_MUTATION_FN_UPDATE,
  FINANCE_MUTATION_FN_VOID,
  FINANCE_REGISTRY_KEY,
  FinanceNonRetriableError,
  kindForMutationFn,
  shouldRetryFinance,
  type FinanceFailureRecord,
  type FinancePendingOp,
} from './outbox';

export const FINANCE_ACCOUNTS_COLLECTION_ID = 'recuerdos-finance-accounts-v1';
export const FINANCE_TRANSACTIONS_COLLECTION_ID = 'recuerdos-finance-transactions-v1';
export const FINANCE_CATEGORIES_COLLECTION_ID = 'recuerdos-finance-categories-v1';
export const FINANCE_PAYEES_COLLECTION_ID = 'recuerdos-finance-payees-v1';
export const FINANCE_CREDIT_STATEMENTS_COLLECTION_ID = 'recuerdos-finance-credit-statements-v1';
export const FINANCE_COMMITMENTS_COLLECTION_ID = 'recuerdos-finance-commitments-v1';
export const FINANCE_OCCURRENCES_COLLECTION_ID = 'recuerdos-finance-commitment-occurrences-v1';
// v2 (M8, ADR 0010): single-leg transfer rows are now presented as
// plain income/expense instead of transfer_leg. Bumping the schema
// version resets persisted rows so stale pre-M8 rows re-sync from the
// server's authorized projection instead of lingering offline.
// v3 (M11): credit statements join the persisted working set and
// account rows gain credit fields; the bump re-syncs both cleanly
// from the server's authorized projections.
// v4 (M12): commitments and their occurrences join the read-
// mirrored working set (offline visibility; mutations stay
// online-only server actions like statement administration).
export const FINANCE_SCHEMA_VERSION = 4;

/** Bounded read working set for the transactions collection (ADR 0011 D5, U-18). */
export const FINANCE_TXN_WORKING_SET = 200;

export interface FinanceDiagnostics {
  pending: number;
  running: number;
  isLeader: boolean;
  online: boolean;
  isOfflineEnabled: boolean;
  mode: string;
  outboxReady: boolean;
}

/** User-facing sync snapshot reported to the shell (Settings tab);
 * the Finance view itself shows no status chrome. */
export interface FinanceSyncStatus {
  online: boolean;
  queued: number;
  syncInAnotherTab: boolean;
  storageWarning: string | null;
}

export interface QueuedFinanceOp {
  /** Offline transaction id (matches the outbox entry). */
  id: string;
  recordIds: string[];
  /** Resolves once the outbox entry is observably persisted (or already delivered). */
  durable: Promise<void>;
  /** Resolves on server acknowledgement; rejects on terminal failure. */
  settled: Promise<unknown>;
}

/** Queue refused before any optimistic change (truthful storage/leader state). */
export class FinanceQueueUnavailableError extends Error {
  readonly reason: 'storage-unavailable' | 'not-leader' | 'disposed';
  constructor(reason: 'storage-unavailable' | 'not-leader' | 'disposed', message: string) {
    super(message);
    this.name = 'FinanceQueueUnavailableError';
    this.reason = reason;
  }
}

/** A second pending modification of the same record was refused (ADR 0011 D2). */
export class FinancePendingRecordError extends Error {
  readonly recordId: string;
  constructor(recordId: string) {
    super('That change is still syncing. Wait for it to finish (or resolve it) before changing this record again.');
    this.name = 'FinancePendingRecordError';
    this.recordId = recordId;
  }
}

export interface TxChanges {
  type?: string;
  amountMinor?: number;
  transactionDate?: string;
  description?: string;
  payeeId?: string | null;
  categoryId?: string | null;
}

export interface FinanceRuntime {
  accounts: Collection<FinanceAccount, string>;
  transactions: Collection<FinanceTransaction, string>;
  categories: Collection<FinanceCategory, string>;
  payees: Collection<FinancePayee, string>;
  statements: Collection<FinanceCreditStatement, string>;
  commitments: Collection<FinanceCommitment, string>;
  occurrences: Collection<FinanceOccurrence, string>;
  /** Deterministic credit reconciliation (generate elapsed
   * statements, attempt due settlements). Fire-and-forget safe:
   * offline or in-flight calls resolve without side effects. */
  reconcileCredit: () => Promise<void>;
  /** False when OPFS persistence was unavailable and rows are memory-only. */
  persisted: boolean;
  /** True when the IndexedDB outbox initialized successfully. */
  outboxReady: boolean;
  refetchAll: () => Promise<void>;
  dispose: () => Promise<void>;
  diagnostics: () => FinanceDiagnostics;
  /** Human-readable reason offline queueing is unavailable, or null when it can queue. */
  queueUnavailableReason: () => string | null;
  queueCreateTransaction: (row: FinanceTransaction) => QueuedFinanceOp;
  queueUpdateTransaction: (current: FinanceTransaction, changes: TxChanges) => QueuedFinanceOp;
  queueVoidTransaction: (current: FinanceTransaction, counterpartId?: string) => QueuedFinanceOp;
  queueCreateTransfer: (fromLeg: FinanceTransaction, toLeg: FinanceTransaction) => QueuedFinanceOp;
  /** Refresh pending-op summaries from the outbox (supported peek API). */
  refreshPending: () => Promise<FinancePendingOp[]>;
  pendingRecordIds: () => ReadonlySet<string>;
  failures: () => FinanceFailureRecord[];
  subscribeFailures: (fn: () => void) => () => void;
  clearFailure: (id: string) => void;
  /** Explicit discard of every queued operation (logout-offline flow, ADR 0011 D8). */
  discardPending: () => Promise<void>;
  /** Whether the last transactions fetch reported older history (nextCursor). */
  hasMoreTransactions: () => boolean;
}

interface PersistenceBundle {
  persistence: ReturnType<typeof createBrowserWASQLitePersistence>;
  coordinator: BrowserCollectionCoordinator;
  database: Awaited<ReturnType<typeof openBrowserWASQLiteOPFSDatabase>>;
}

async function tryPersistence(scope: PrincipalScope): Promise<PersistenceBundle | null> {
  try {
    // The legacy scoped name exceeds the wa-sqlite OPFS name cap
    // (see scopedShortDatabaseName): try it first (preserves any
    // store that ever opened), then fall back to the short name.
    let database: Awaited<ReturnType<typeof openBrowserWASQLiteOPFSDatabase>>;
    try {
      database = await openBrowserWASQLiteOPFSDatabase({
        databaseName: scopedDatabaseName(scope, 'finance-v1'),
      });
    } catch {
      database = await openBrowserWASQLiteOPFSDatabase({
        databaseName: await scopedShortDatabaseName(scope, 'finance-v1'),
      });
    }
    const coordinator = new BrowserCollectionCoordinator({
      dbName: scopedCoordinatorName(scope),
    });
    const persistence = createBrowserWASQLitePersistence({ database, coordinator });
    return { persistence, coordinator, database };
  } catch (e) {
    // OPFS unavailable (private mode, quota, old browser): collections
    // degrade to memory-only and the outbox is not started — offline
    // queueing stays disabled, never faked.
    console.warn(
      'finance OPFS persistence unavailable:',
      e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    );
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function modifiedRows(mutations: readonly { modified?: unknown }[]): FinanceTransaction[] {
  const rows: FinanceTransaction[] = [];
  for (const m of mutations) {
    const row = m.modified as FinanceTransaction | undefined;
    if (row && typeof row === 'object' && typeof row.id === 'string') rows.push(row);
  }
  return rows;
}

function extractRecordIds(tx: OfflineTransaction): string[] {
  return modifiedRows(tx.mutations).map((r) => r.id);
}

/**
 * Build the per-principal finance runtime. Must be called only after
 * the server session has established the principal, and disposed on
 * logout/account switch so the next principal never loads these rows
 * or delivers this principal's queue (executor disposed first).
 */
export async function initFinance(
  scope: PrincipalScope,
  opts?: { onAuthExpired?: (reason: string) => void },
): Promise<FinanceRuntime> {
  const bundle = await tryPersistence(scope);
  const queryClient = new QueryClient();
  let txnNextCursor: string | null = null;

  const withPersistence = <T extends { id: string }>(options: {
    id: string;
    queryKey: readonly string[];
    queryFn: () => Promise<T[]>;
  }): Collection<T, string> => {
    const opts2 = bundle
      ? persistedCollectionOptions<T, string>({
          ...queryCollectionOptions({
            id: options.id,
            queryClient,
            queryKey: options.queryKey,
            getKey: (row: T): string => row.id,
            queryFn: options.queryFn,
          }),
          persistence: bundle.persistence,
          schemaVersion: FINANCE_SCHEMA_VERSION,
          initialRender: { strategy: 'network-first', networkTimeoutMs: 2_000 },
        })
      : queryCollectionOptions<T, string>({
          id: options.id,
          queryClient,
          queryKey: options.queryKey,
          getKey: (row: T): string => row.id,
          queryFn: options.queryFn,
        });
    // Both branches build Collection<T, string> (getKey returns row.id);
    // the RC types surface a string|number default on the unpersisted
    // branch, so normalize the static type here (runtime is unaffected).
    const create = createCollection as unknown as (o: unknown) => Collection<T, string>;
    return create(opts2);
  };

  const accounts = withPersistence<FinanceAccount>({
    id: FINANCE_ACCOUNTS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-accounts'),
    queryFn: () => listAccounts(true),
  });
  const transactions = withPersistence<FinanceTransaction>({
    id: FINANCE_TRANSACTIONS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-transactions'),
    queryFn: async () => {
      const page = await listTransactions({ limit: FINANCE_TXN_WORKING_SET });
      txnNextCursor = page.nextCursor;
      return page.transactions;
    },
  });
  const categories = withPersistence<FinanceCategory>({
    id: FINANCE_CATEGORIES_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-categories'),
    queryFn: () => listCategories(),
  });
  const payees = withPersistence<FinancePayee>({
    id: FINANCE_PAYEES_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-payees'),
    queryFn: () => listPayees(),
  });
  const statements = withPersistence<FinanceCreditStatement>({
    id: FINANCE_CREDIT_STATEMENTS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-credit-statements'),
    queryFn: () => listCreditStatements(),
  });
  const commitments = withPersistence<FinanceCommitment>({
    id: FINANCE_COMMITMENTS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-commitments'),
    queryFn: () => listCommitments(),
  });
  const occurrences = withPersistence<FinanceOccurrence>({
    id: FINANCE_OCCURRENCES_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-commitment-occurrences'),
    queryFn: () => listOccurrences(),
  });

  // Request persistent storage opportunistically (diagnostics value
  // only — a grant is not protection against eviction, ADR 0011 D9).
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    /* storage API unavailable */
  }

  let disposed = false;
  let isLeader = false;
  let authNotified = false;
  const failuresList: FinanceFailureRecord[] = [];
  const failureListeners = new Set<() => void>();
  const pendingByTx = new Map<string, string[]>();
  let pendingRecordIdSet = new Set<string>();

  const notifyAuthExpired = () => {
    if (disposed || authNotified) return;
    authNotified = true;
    opts?.onAuthExpired?.(
      'Your session has expired. Sign in again as the same user — queued changes are kept on this device and will sync then.',
    );
  };

  const recordFailure = (f: FinanceFailureRecord) => {
    failuresList.push(f);
    for (const fn of failureListeners) fn();
  };

  // Fire-and-forget refetch after server acknowledgement. Awaiting it
  // inside the mutation function deadlocks restored transactions
  // (verified PoC defect, OFFLINE_AND_SYNC §2 finding 1) — never await.
  let reconcileInFlight: Promise<void> | null = null;
  const reconcileCredit = (): Promise<void> => {
    if (disposed || reconcileInFlight) return reconcileInFlight ?? Promise.resolve();
    if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve();
    reconcileInFlight = (async () => {
      try {
        await apiReconcileCredit();
        await Promise.allSettled([
          statements.utils.refetch({ throwOnError: false }),
          accounts.utils.refetch({ throwOnError: false }),
          transactions.utils.refetch({ throwOnError: false }),
        ]);
      } catch {
        /* offline or unauthenticated: reconciliation retries on the
           next finance init / visibility / acknowledged mutation */
      } finally {
        reconcileInFlight = null;
      }
    })();
    return reconcileInFlight;
  };
  const refetchAfterAck = () => {
    void Promise.allSettled([
      transactions.utils.refetch({ throwOnError: false }),
      accounts.utils.refetch({ throwOnError: false }),
      commitments.utils.refetch({ throwOnError: false }),
      occurrences.utils.refetch({ throwOnError: false }),
    ]).catch(() => undefined);
    // A synced transaction can change statement proposals (and a
    // due settlement can now succeed); reconcile deterministically.
    void reconcileCredit();
  };

  let executor: OfflineExecutor | null = null;
  let outboxReady = false;

  if (bundle) {
    const throwMapped = (
      e: unknown,
      mutationFnName: string,
      txId: string,
      recordIds: string[],
      intended: FinanceTransaction[],
    ): never => {
      if (e instanceof FinanceApiError && e.status === 401) notifyAuthExpired();
      const mapped = classifyFinanceError(e);
      if (mapped instanceof FinanceNonRetriableError) {
        recordFailure({
          id: txId,
          kind: kindForMutationFn(mutationFnName),
          mutationFnName,
          recordIds,
          status: mapped.status,
          code: mapped.code,
          message: mapped.message,
          currentRevision:
            typeof mapped.details?.currentRevision === 'number' ? mapped.details.currentRevision : undefined,
          intended,
          at: new Date().toISOString(),
        });
      }
      throw mapped;
    };

    executor = startOfflineExecutor({
      collections: { [FINANCE_REGISTRY_KEY]: transactions },
      storage: createIdbStorageAdapter(scopedOutboxDbName(scope)),
      shouldRetry: (error) => shouldRetryFinance(error),
      onLeadershipChange: (leader) => {
        isLeader = leader;
      },
      mutationFns: {
        [FINANCE_MUTATION_FN_CREATE]: async ({ transaction, idempotencyKey }) => {
          const rows = modifiedRows(transaction.mutations);
          const row = rows[0];
          if (!row) {
            throw new FinanceNonRetriableError(0, 'missing_payload', 'queued transaction payload is missing');
          }
          try {
            await createTransaction(
              {
                id: row.id,
                accountId: row.accountId,
                type: row.type as 'income' | 'expense' | 'adjustment',
                amountMinor: row.amountMinor,
                currencyCode: row.currencyCode,
                transactionDate: row.transactionDate,
                description: row.description,
                payeeId: row.payeeId,
                categoryId: row.categoryId,
              },
              idempotencyKey,
            );
          } catch (e) {
            throwMapped(e, FINANCE_MUTATION_FN_CREATE, transaction.id, [row.id], rows);
          }
          refetchAfterAck();
        },
        [FINANCE_MUTATION_FN_UPDATE]: async ({ transaction, idempotencyKey }) => {
          const rows = modifiedRows(transaction.mutations);
          const row = rows[0];
          if (!row) {
            throw new FinanceNonRetriableError(0, 'missing_payload', 'queued transaction payload is missing');
          }
          try {
            await updateTransaction(
              row.id,
              {
                type: row.type,
                amountMinor: row.amountMinor,
                transactionDate: row.transactionDate,
                description: row.description,
                // The optimistic row is the full intended row: absent
                // payee/category means intentionally none (clear).
                payeeId: row.payeeId ?? '',
                categoryId: row.categoryId ?? '',
                // onMutate sets optimistic revision = snapshot revision + 1,
                // so the snapshot's revision (what the user saw in the
                // form) is recoverable after serialization/restore.
                expectedRevision: row.revision - 1,
              },
              idempotencyKey,
            );
          } catch (e) {
            throwMapped(e, FINANCE_MUTATION_FN_UPDATE, transaction.id, [row.id], rows);
          }
          refetchAfterAck();
        },
        [FINANCE_MUTATION_FN_VOID]: async ({ transaction, idempotencyKey }) => {
          const rows = modifiedRows(transaction.mutations);
          const row = rows[0];
          if (!row) {
            throw new FinanceNonRetriableError(0, 'missing_payload', 'queued transaction payload is missing');
          }
          try {
            // Optimistic revision = clicked row's revision + 1 (see update).
            await voidTransaction(row.id, row.revision - 1, idempotencyKey);
          } catch (e) {
            throwMapped(e, FINANCE_MUTATION_FN_VOID, transaction.id, rows.map((r) => r.id), rows);
          }
          refetchAfterAck();
        },
        [FINANCE_MUTATION_FN_CREATE_TRANSFER]: async ({ transaction, idempotencyKey }) => {
          const rows = modifiedRows(transaction.mutations);
          const fromLeg = rows.find((r) => r.amountMinor < 0);
          const toLeg = rows.find((r) => r.amountMinor > 0);
          if (!fromLeg || !toLeg) {
            throw new FinanceNonRetriableError(0, 'missing_payload', 'queued transfer payload is missing');
          }
          try {
            await createTransfer(
              {
                id: fromLeg.transferId,
                fromAccountId: fromLeg.accountId,
                toAccountId: toLeg.accountId,
                amountMinor: -fromLeg.amountMinor,
                transactionDate: fromLeg.transactionDate,
                description: fromLeg.description,
              },
              idempotencyKey,
            );
          } catch (e) {
            throwMapped(e, FINANCE_MUTATION_FN_CREATE_TRANSFER, transaction.id, rows.map((r) => r.id), rows);
          }
          refetchAfterAck();
        },
      },
    });

    try {
      await executor.waitForInit();
      outboxReady = executor.mode === 'offline';
    } catch {
      outboxReady = false;
    }
    isLeader = executor.isOfflineEnabled ? true : isLeader;
  }

  const cleanupPending = (txId: string) => {
    pendingByTx.delete(txId);
    pendingRecordIdSet = new Set([...pendingRecordIdSet].filter((rid) => {
      for (const ids of pendingByTx.values()) if (ids.includes(rid)) return true;
      return false;
    }));
  };

  const refreshPending = async (): Promise<FinancePendingOp[]> => {
    if (!executor || !outboxReady) return [];
    const txs = await executor.peekOutbox().catch((): OfflineTransaction[] => []);
    const ops: FinancePendingOp[] = txs.map((t) => ({
      id: t.id,
      kind: kindForMutationFn(t.mutationFnName),
      mutationFnName: t.mutationFnName,
      recordIds: extractRecordIds(t),
      createdAt: t.createdAt instanceof Date ? t.createdAt.toISOString() : String(t.createdAt),
    }));
    const merged = new Set<string>();
    for (const op of ops) for (const rid of op.recordIds) merged.add(rid);
    for (const ids of pendingByTx.values()) for (const rid of ids) merged.add(rid);
    pendingRecordIdSet = merged;
    return ops;
  };
  if (executor && outboxReady) {
    void refreshPending().catch(() => undefined);
  }

  // Start synced loads after outbox restore (restored optimistic state
  // is applied by the executor during waitForInit above).
  for (const c of [accounts, transactions, categories, payees, statements, commitments, occurrences]) {
    void c.preload().catch(() => {
      /* surfaced via collection health / live query states */
    });
  }

  const queueUnavailableReason = (): string | null => {
    if (disposed) return 'Finance storage is closing…';
    if (!bundle || !executor || !outboxReady) {
      return 'Offline storage is unavailable on this device — changes will not be saved durably.';
    }
    if (!executor.isOfflineEnabled) {
      return 'Another tab is handling sync on this device. Use that tab to save changes that sync offline.';
    }
    return null;
  };

  const assertQueueable = (recordIds: string[]) => {
    if (disposed) {
      throw new FinanceQueueUnavailableError('disposed', 'Finance storage is closing — nothing was saved.');
    }
    if (!bundle || !executor || !outboxReady) {
      throw new FinanceQueueUnavailableError(
        'storage-unavailable',
        'Offline storage is unavailable on this device — changes will not be saved durably.',
      );
    }
    if (!executor.isOfflineEnabled) {
      throw new FinanceQueueUnavailableError(
        'not-leader',
        'Another tab is handling sync on this device — this tab cannot save changes durably.',
      );
    }
    for (const rid of recordIds) {
      if (pendingRecordIdSet.has(rid)) throw new FinancePendingRecordError(rid);
    }
  };

  const trackAction = (
    tx: { id: string; when: (s: 'settled') => Promise<unknown> },
    recordIds: string[],
  ): QueuedFinanceOp => {
    const id = tx.id;
    pendingByTx.set(id, recordIds);
    for (const rid of recordIds) pendingRecordIdSet.add(rid);

    const settle: { state: 'pending' | 'fulfilled' | 'rejected'; error?: unknown } = { state: 'pending' };
    const settled = tx.when('settled').then(
      (v) => {
        settle.state = 'fulfilled';
        cleanupPending(id);
        return v;
      },
      (e: unknown) => {
        settle.state = 'rejected';
        settle.error = e;
        cleanupPending(id);
        throw e;
      },
    );
    void settled.catch(() => undefined);

    const durable = (async (): Promise<void> => {
      const deadline = Date.now() + 10_000;
      for (;;) {
        if (settle.state === 'fulfilled') return;
        if (settle.state === 'rejected') {
          // A NonRetriableError settle means the mutation function ran
          // and the server rejected it — persistence necessarily
          // succeeded first (online fast path may already have removed
          // the entry before any peek could observe it). Only other
          // settle failures (storage/persist errors) refute durability.
          if (settle.error instanceof FinanceNonRetriableError) return;
          throw settle.error instanceof Error ? settle.error : new Error('change could not be saved durably');
        }
        if (executor) {
          const ops = await executor.peekOutbox().catch(() => null);
          if (ops && ops.some((o) => o.id === id)) return;
        }
        if (Date.now() > deadline) {
          throw new Error('change could not be confirmed as saved on this device');
        }
        await sleep(25);
      }
    })();
    void durable.catch(() => undefined);

    return { id, recordIds, durable, settled };
  };

  const createAction = executor
    ? executor.createOfflineAction<FinanceTransaction>({
        mutationFnName: FINANCE_MUTATION_FN_CREATE,
        onMutate: (row) => {
          transactions.insert(row);
        },
      })
    : null;
  const updateAction = executor
    ? executor.createOfflineAction<{ current: FinanceTransaction; changes: TxChanges }>({
        mutationFnName: FINANCE_MUTATION_FN_UPDATE,
        onMutate: ({ current, changes }) => {
          transactions.update(current.id, (d) => {
            if (changes.type !== undefined) d.type = changes.type as FinanceTransaction['type'];
            if (changes.amountMinor !== undefined) d.amountMinor = changes.amountMinor;
            if (changes.transactionDate !== undefined) d.transactionDate = changes.transactionDate;
            if (changes.description !== undefined) d.description = changes.description;
            if (changes.payeeId !== undefined) d.payeeId = changes.payeeId ?? undefined;
            if (changes.categoryId !== undefined) d.categoryId = changes.categoryId ?? undefined;
            d.updatedAt = new Date().toISOString();
            d.revision = current.revision + 1;
          });
        },
      })
    : null;
  const voidAction = executor
    ? executor.createOfflineAction<{ current: FinanceTransaction; counterpartId?: string }>({
        mutationFnName: FINANCE_MUTATION_FN_VOID,
        onMutate: ({ current, counterpartId }) => {
          const now = new Date().toISOString();
          const applyVoid = (id: string, baseRevision: number) => {
            const get = (transactions as unknown as { get?: (k: string) => FinanceTransaction | undefined }).get;
            const existing = typeof get === 'function' ? get.call(transactions, id) : undefined;
            if (!existing) return;
            transactions.update(id, (d) => {
              d.voidedAt = now;
              d.voidedBy = scope.userId;
              d.updatedAt = now;
              d.revision = baseRevision + 1;
            });
          };
          applyVoid(current.id, current.revision);
          if (counterpartId && counterpartId !== current.id) {
            const get = (transactions as unknown as { get?: (k: string) => FinanceTransaction | undefined }).get;
            const cp = typeof get === 'function' ? get.call(transactions, counterpartId) : undefined;
            if (cp) applyVoid(counterpartId, cp.revision);
          }
        },
      })
    : null;
  const transferAction = executor
    ? executor.createOfflineAction<{ fromLeg: FinanceTransaction; toLeg: FinanceTransaction }>({
        mutationFnName: FINANCE_MUTATION_FN_CREATE_TRANSFER,
        onMutate: ({ fromLeg, toLeg }) => {
          transactions.insert(fromLeg);
          transactions.insert(toLeg);
        },
      })
    : null;

  const refetchAll = async () => {
    await Promise.allSettled([
      accounts.utils.refetch({ throwOnError: false }),
      transactions.utils.refetch({ throwOnError: false }),
      categories.utils.refetch({ throwOnError: false }),
      payees.utils.refetch({ throwOnError: false }),
      statements.utils.refetch({ throwOnError: false }),
      commitments.utils.refetch({ throwOnError: false }),
      occurrences.utils.refetch({ throwOnError: false }),
    ]);
  };

  return {
    accounts,
    transactions,
    categories,
    payees,
    statements,
    commitments,
    occurrences,
    reconcileCredit,
    persisted: bundle !== null,
    outboxReady,
    refetchAll,
    diagnostics: () => ({
      pending: executor?.getPendingCount() ?? 0,
      running: executor?.getRunningCount() ?? 0,
      isLeader,
      // Live navigator.onLine AND the executor detector (its cached
      // state only updates on online/offline events).
      online: navigator.onLine && (executor ? executor.isOnline() : true),
      isOfflineEnabled: executor?.isOfflineEnabled ?? false,
      mode: executor?.mode ?? 'online-only',
      outboxReady,
    }),
    queueUnavailableReason,
    queueCreateTransaction: (row) => {
      assertQueueable([row.id]);
      if (!createAction) throw new FinanceQueueUnavailableError('storage-unavailable', 'Offline storage is unavailable.');
      return trackAction(createAction(row), [row.id]);
    },
    queueUpdateTransaction: (current, changes) => {
      assertQueueable([current.id]);
      if (!updateAction) throw new FinanceQueueUnavailableError('storage-unavailable', 'Offline storage is unavailable.');
      return trackAction(updateAction({ current, changes }), [current.id]);
    },
    queueVoidTransaction: (current, counterpartId) => {
      const recordIds = counterpartId ? [current.id, counterpartId] : [current.id];
      assertQueueable(recordIds);
      if (!voidAction) throw new FinanceQueueUnavailableError('storage-unavailable', 'Offline storage is unavailable.');
      return trackAction(voidAction({ current, counterpartId }), recordIds);
    },
    queueCreateTransfer: (fromLeg, toLeg) => {
      assertQueueable([fromLeg.id, toLeg.id]);
      if (!transferAction) throw new FinanceQueueUnavailableError('storage-unavailable', 'Offline storage is unavailable.');
      return trackAction(transferAction({ fromLeg, toLeg }), [fromLeg.id, toLeg.id]);
    },
    refreshPending,
    pendingRecordIds: () => pendingRecordIdSet,
    failures: () => [...failuresList],
    subscribeFailures: (fn) => {
      failureListeners.add(fn);
      return () => {
        failureListeners.delete(fn);
      };
    },
    clearFailure: (id) => {
      const idx = failuresList.findIndex((f) => f.id === id);
      if (idx >= 0) {
        failuresList.splice(idx, 1);
        for (const fn of failureListeners) fn();
      }
    },
    discardPending: async () => {
      if (!executor) return;
      await executor.clearOutbox();
      pendingByTx.clear();
      pendingRecordIdSet = new Set();
    },
    hasMoreTransactions: () => txnNextCursor !== null,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      // Stop/pause the old principal's executor before anything else
      // initializes, so its queue can never deliver under another
      // session (ADR 0011 D6/D8).
      executor?.dispose();
      await Promise.allSettled([
        accounts.cleanup(),
        transactions.cleanup(),
        categories.cleanup(),
        payees.cleanup(),
        statements.cleanup(),
        commitments.cleanup(),
        occurrences.cleanup(),
      ]);
      bundle?.coordinator.dispose();
      await bundle?.database.close?.();
    },
  };
}
