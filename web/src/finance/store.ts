/**
 * Finance TanStack DB collections (M7). Architecture mirrors the
 * slice-2 PoC (web/src/poc/store.ts) with production principal scopes
 * (web/src/auth/scoped.ts):
 *
 * - One OPFS SQLite database per principal (scopedDatabaseName),
 *   BrowserCollectionCoordinator for multi-tab coordination.
 * - Collections are READ-MIRRORED from the server's authorized
 *   projections: the server returns only rows the caller may see, so
 *   a principal's persisted rows never contain another member's
 *   private data. Client-side filtering in the panel is presentation
 *   only — never authorization.
 * - NO offline mutation executor is registered for finance in M7.
 *   Writes go directly to the authenticated online API and collections
 *   refetch afterwards. Offline finance is Roadmap Milestone 7.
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
import type { PrincipalScope } from '../auth/scoped';
import { scopedCoordinatorName, scopedDatabaseName, scopedQueryKey } from '../auth/scoped';
import {
  listAccounts,
  listCategories,
  listPayees,
  listTransactions,
  type FinanceAccount,
  type FinanceCategory,
  type FinancePayee,
  type FinanceTransaction,
} from './api';

export const FINANCE_ACCOUNTS_COLLECTION_ID = 'recuerdos-finance-accounts-v1';
export const FINANCE_TRANSACTIONS_COLLECTION_ID = 'recuerdos-finance-transactions-v1';
export const FINANCE_CATEGORIES_COLLECTION_ID = 'recuerdos-finance-categories-v1';
export const FINANCE_PAYEES_COLLECTION_ID = 'recuerdos-finance-payees-v1';
// v2 (M8, ADR 0010): single-leg transfer rows are now presented as
// plain income/expense instead of transfer_leg. Bumping the schema
// version resets persisted rows so stale pre-M8 rows re-sync from the
// server's authorized projection instead of lingering offline.
export const FINANCE_SCHEMA_VERSION = 2;

/** Bounded read working set for the transactions collection (M7). */
export const FINANCE_TXN_WORKING_SET = 200;

export interface FinanceRuntime {
  accounts: Collection<FinanceAccount, string>;
  transactions: Collection<FinanceTransaction, string>;
  categories: Collection<FinanceCategory, string>;
  payees: Collection<FinancePayee, string>;
  /** False when OPFS persistence was unavailable and rows are memory-only. */
  persisted: boolean;
  refetchAll: () => Promise<void>;
  dispose: () => Promise<void>;
}

interface PersistenceBundle {
  persistence: ReturnType<typeof createBrowserWASQLitePersistence>;
  coordinator: BrowserCollectionCoordinator;
  database: Awaited<ReturnType<typeof openBrowserWASQLiteOPFSDatabase>>;
}

async function tryPersistence(scope: PrincipalScope): Promise<PersistenceBundle | null> {
  try {
    const database = await openBrowserWASQLiteOPFSDatabase({
      databaseName: scopedDatabaseName(scope, 'finance-v1'),
    });
    const coordinator = new BrowserCollectionCoordinator({
      dbName: scopedCoordinatorName(scope),
    });
    const persistence = createBrowserWASQLitePersistence({ database, coordinator });
    return { persistence, coordinator, database };
  } catch {
    // OPFS unavailable (private mode, quota, old browser): truthful
    // degradation to memory-only collections — never fake durability.
    return null;
  }
}

/**
 * Build the per-principal finance runtime. Must be called only after
 * the server session has established the principal, and disposed on
 * logout/account switch so the next principal never loads these rows.
 */
export async function initFinance(scope: PrincipalScope): Promise<FinanceRuntime> {
  const bundle = await tryPersistence(scope);
  const queryClient = new QueryClient();

  const withPersistence = <T extends { id: string }>(options: {
    id: string;
    queryKey: readonly string[];
    queryFn: () => Promise<T[]>;
  }): Collection<T, string> => {
    const opts = bundle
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
    return create(opts);
  };

  const accounts = withPersistence<FinanceAccount>({
    id: FINANCE_ACCOUNTS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-accounts'),
    queryFn: () => listAccounts(true),
  });
  const transactions = withPersistence<FinanceTransaction>({
    id: FINANCE_TRANSACTIONS_COLLECTION_ID,
    queryKey: scopedQueryKey(scope, 'finance-transactions'),
    queryFn: async () => (await listTransactions({ limit: FINANCE_TXN_WORKING_SET })).transactions,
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

  for (const c of [accounts, transactions, categories, payees]) {
    void c.preload().catch(() => {
      /* surfaced via collection health / live query states */
    });
  }

  let disposed = false;
  return {
    accounts,
    transactions,
    categories,
    payees,
    persisted: bundle !== null,
    refetchAll: async () => {
      await Promise.allSettled([
        accounts.utils.refetch({ throwOnError: false }),
        transactions.utils.refetch({ throwOnError: false }),
        categories.utils.refetch({ throwOnError: false }),
        payees.utils.refetch({ throwOnError: false }),
      ]);
    },
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      await Promise.allSettled([
        accounts.cleanup(),
        transactions.cleanup(),
        categories.cleanup(),
        payees.cleanup(),
      ]);
      bundle?.coordinator.dispose();
      await bundle?.database.close?.();
    },
  };
}
