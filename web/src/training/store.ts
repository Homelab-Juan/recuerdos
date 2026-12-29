import { createCollection, type Collection } from '@tanstack/db';
import { queryCollectionOptions } from '@tanstack/query-db-collection';
import {
  BrowserCollectionCoordinator,
  createBrowserWASQLitePersistence,
  openBrowserWASQLiteOPFSDatabase,
  persistedCollectionOptions,
} from '@tanstack/browser-db-sqlite-persistence';
import { QueryClient } from '@tanstack/query-core';
import { scopedCoordinatorName, scopedDatabaseName, scopedQueryKey, scopedShortDatabaseName, type PrincipalScope } from '../auth/scoped';
import { listPlans, listWorkouts, listDocWorkouts, type TrainingPlan, type Workout } from './api';
import type { DocWorkoutRow } from './doc';

export const TRAINING_WORKOUTS_COLLECTION_ID = 'recuerdos-training-workouts-v1';
export const TRAINING_PLANS_COLLECTION_ID = 'recuerdos-training-plans-v1';
export const TRAINING_DOC_WORKOUTS_COLLECTION_ID = 'recuerdos-training-doc-workouts-v1';
export const TRAINING_SCHEMA_VERSION = 1;

interface PersistenceBundle {
  persistence: ReturnType<typeof createBrowserWASQLitePersistence>;
  coordinator: BrowserCollectionCoordinator;
  database: Awaited<ReturnType<typeof openBrowserWASQLiteOPFSDatabase>>;
}

async function tryPersistence(scope: PrincipalScope): Promise<PersistenceBundle | null> {
  try {
    let database: Awaited<ReturnType<typeof openBrowserWASQLiteOPFSDatabase>>;
    try {
      database = await openBrowserWASQLiteOPFSDatabase({ databaseName: scopedDatabaseName(scope, 'training-v1') });
    } catch {
      database = await openBrowserWASQLiteOPFSDatabase({ databaseName: await scopedShortDatabaseName(scope, 'training-v1') });
    }
    const coordinator = new BrowserCollectionCoordinator({ dbName: `${scopedCoordinatorName(scope)}-training` });
    return { persistence: createBrowserWASQLitePersistence({ database, coordinator }), coordinator, database };
  } catch {
    return null;
  }
}

export interface TrainingRuntime {
  workouts: Collection<Workout, string>;
  plans: Collection<TrainingPlan, string>;
  docWorkouts: Collection<DocWorkoutRow, string>;
  persisted: boolean;
  preload: () => Promise<void>;
  refresh: () => Promise<boolean>;
  dispose: () => Promise<void>;
}

export async function initTraining(scope: PrincipalScope): Promise<TrainingRuntime> {
  const bundle = await tryPersistence(scope);
  const queryClient = new QueryClient();
  const collection = <T extends { id: string }>(id: string, suffix: string, queryFn: () => Promise<T[]>): Collection<T, string> => {
    const base = queryCollectionOptions({
      id,
      queryClient,
      queryKey: scopedQueryKey(scope, suffix),
      getKey: (row: T): string => row.id,
      queryFn,
    });
    const options = bundle
      ? persistedCollectionOptions({
          ...base,
          persistence: bundle.persistence,
          schemaVersion: TRAINING_SCHEMA_VERSION,
          initialRender: { strategy: 'network-first', networkTimeoutMs: 2_000 },
        })
      : base;
    const create = createCollection as unknown as (o: unknown) => Collection<T, string>;
    return create(options);
  };
  const workouts = collection(TRAINING_WORKOUTS_COLLECTION_ID, 'training-workouts', () => listWorkouts(200));
  const plans = collection(TRAINING_PLANS_COLLECTION_ID, 'training-plans', () => listPlans());
  // ADR 0026 S3: the engine document's workouts, flattened to list rows.
  const docWorkouts = collection(TRAINING_DOC_WORKOUTS_COLLECTION_ID, 'training-doc-workouts', () => listDocWorkouts());
  try { void navigator.storage?.persist?.().catch(() => undefined); } catch { /* optional browser API */ }
  let disposed = false;
  const refresh = async (): Promise<boolean> => {
    if (disposed || !navigator.onLine) return false;
    await Promise.all([
      workouts.utils.refetch({ throwOnError: true }),
      plans.utils.refetch({ throwOnError: true }),
      docWorkouts.utils.refetch({ throwOnError: true }),
    ]);
    return true;
  };
  return {
    workouts,
    plans,
    docWorkouts,
    persisted: bundle !== null,
    preload: async () => { await Promise.all([workouts.preload(), plans.preload(), docWorkouts.preload()]); },
    refresh,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      await Promise.allSettled([workouts.cleanup(), plans.cleanup(), docWorkouts.cleanup()]);
      bundle?.coordinator.dispose();
      await bundle?.database.close?.();
    },
  };
}

function trainingFreshnessKey(scope: PrincipalScope): string {
  // Match the established principal-scoped namespace, storing only freshness
  // metadata here; workout and plan rows remain in OPFS SQLite.
  return `recuerdos-training-last-refresh-u${scope.userId}-h${scope.householdId}`;
}

export function readTrainingLastRefreshed(scope: PrincipalScope): string | null {
  try {
    const value = localStorage.getItem(trainingFreshnessKey(scope));
    return value && Number.isFinite(Date.parse(value)) ? value : null;
  } catch {
    return null;
  }
}

export function persistTrainingLastRefreshed(scope: PrincipalScope, value: string): void {
  try {
    localStorage.setItem(trainingFreshnessKey(scope), value);
  } catch {
    // The authoritative rows remain in OPFS/server; freshness metadata is advisory.
  }
}
