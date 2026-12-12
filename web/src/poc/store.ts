import { QueryClient } from '@tanstack/query-core';
import { createCollection, type Collection } from '@tanstack/db';
import { queryCollectionOptions } from '@tanstack/query-db-collection';
import {
  BrowserCollectionCoordinator,
  createBrowserWASQLitePersistence,
  openBrowserWASQLiteOPFSDatabase,
  persistedCollectionOptions,
} from '@tanstack/browser-db-sqlite-persistence';
import {
  NonRetriableError,
  startOfflineExecutor,
  type OfflineExecutor,
} from '@tanstack/offline-transactions';
import {
  POC_COLLECTION_ID,
  POC_MUTATION_FN_NAME,
  POC_REGISTRY_KEY,
  POC_SCHEMA_VERSION,
  pocCoordinatorName,
  pocDatabaseName,
  pocOutboxDbName,
  pocQueryKey,
} from './namespaces';
import { createIdbStorageAdapter } from './idbStorage';
import { PocHttpError, toMutationError } from './classify';

export interface PocNote {
  id: string;
  text: string;
  /** ISO-8601 UTC instant. Server value wins after reconciliation. */
  createdAt: string;
}

export interface PocDiagnostics {
  mode: string;
  isOfflineEnabled: boolean;
  isLeader: boolean;
  pending: number;
  online: boolean;
}

export interface PocRuntime {
  principal: string;
  collection: Collection<PocNote, string>;
  executor: OfflineExecutor;
  addNote: (text: string) => { id: string; settled: Promise<unknown> };
  diagnostics: () => PocDiagnostics;
  dispose: () => Promise<void>;
}

const PRINCIPAL_HEADER = 'X-Poc-Principal';

/**
 * Build the per-principal PoC runtime:
 * 1. OPFS SQLite database (wa-sqlite) named for the principal.
 * 2. BrowserCollectionCoordinator — tab coordination for the OPFS store.
 * 3. Eager Query Collection wrapped in persistedCollectionOptions
 *    (bounded by the server's per-principal list; NOT syncMode on-demand).
 * 4. Offline executor with its own per-principal IndexedDB outbox and its
 *    own leader election (separate mechanism from the coordinator).
 *
 * Throws (e.g. PersistenceUnavailableError) when durable browser storage is
 * unavailable; the caller must surface that instead of claiming durability.
 */
export async function initPoc(principal: string): Promise<PocRuntime> {
  const database = await openBrowserWASQLiteOPFSDatabase({
    databaseName: pocDatabaseName(principal),
  });
  const coordinator = new BrowserCollectionCoordinator({
    dbName: pocCoordinatorName(principal),
  });
  const persistence = createBrowserWASQLitePersistence({ database, coordinator });
  const queryClient = new QueryClient();

  const collection = createCollection(
    persistedCollectionOptions<PocNote, string>({
      ...queryCollectionOptions({
        id: POC_COLLECTION_ID,
        queryClient,
        queryKey: pocQueryKey(principal),
        getKey: (note: PocNote) => note.id,
        queryFn: async () => {
          const response = await fetch('/api/v1/poc/notes', {
            headers: { [PRINCIPAL_HEADER]: principal },
          });
          if (!response.ok) {
            throw new PocHttpError(response.status, `list notes failed (HTTP ${response.status})`);
          }
          const body = (await response.json()) as { notes: PocNote[] };
          return body.notes;
        },
      }),
      persistence,
      schemaVersion: POC_SCHEMA_VERSION,
      // Show restored OPFS rows promptly when offline; with no restored
      // rows the collection waits for the network (never a fake empty).
      initialRender: { strategy: 'network-first', networkTimeoutMs: 2_000 },
    }),
  );

  let isLeader = false;
  const executor = startOfflineExecutor({
    collections: { [POC_REGISTRY_KEY]: collection },
    storage: createIdbStorageAdapter(pocOutboxDbName(principal)),
    onLeadershipChange: (leader) => {
      isLeader = leader;
    },
    mutationFns: {
      [POC_MUTATION_FN_NAME]: async ({ transaction, idempotencyKey }) => {
        const note = transaction.mutations[0]?.modified as unknown as PocNote | undefined;
        if (!note) throw new NonRetriableError('PoC mutation is missing its note payload');
        let response: Response;
        try {
          response = await fetch('/api/v1/poc/notes', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [PRINCIPAL_HEADER]: principal,
              'Idempotency-Key': idempotencyKey,
            },
            body: JSON.stringify({ id: note.id, text: note.text }),
          });
        } catch {
          // Network failure: retriable, the outbox entry is kept.
          throw new PocHttpError(0, 'network unreachable while delivering note');
        }
        if (!response.ok) throw toMutationError(response.status);
        // Server acknowledged. Reconcile canonical rows (server createdAt)
        // WITHOUT awaiting inside the mutation function: on a restored
        // outbox transaction, awaiting refetch deadlocks (observed in the
        // slice-2 e2e: entry stuck `running` after a successful POST,
        // because refetch's application boundary waits for the restoration
        // transaction that only settles when this function returns).
        void collection.utils.refetch({ throwOnError: false }).catch(() => {
          /* reconciliation failure surfaces via collection health */
        });
      },
    },
  });

  // Restores queued optimistic state; rejects if the outbox cannot be read.
  await executor.waitForInit();
  // Start the synced load without blocking offline actions on it.
  void collection.preload().catch(() => {
    /* surfaced via collection health / live query states */
  });

  const addAction = executor.createOfflineAction<PocNote>({
    mutationFnName: POC_MUTATION_FN_NAME,
    onMutate: (note) => {
      collection.insert(note);
    },
  });

  let disposed = false;
  return {
    principal,
    collection,
    executor,
    addNote: (text) => {
      const note: PocNote = {
        id: crypto.randomUUID(),
        text,
        createdAt: new Date().toISOString(),
      };
      const transaction = addAction(note);
      return { id: note.id, settled: transaction.when('settled') };
    },
    diagnostics: () => ({
      mode: executor.mode,
      isOfflineEnabled: executor.isOfflineEnabled,
      isLeader,
      pending: executor.getPendingCount(),
      online: executor.isOnline(),
    }),
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      executor.dispose();
      await collection.cleanup();
      coordinator.dispose();
      await database.close?.();
    },
  };
}
