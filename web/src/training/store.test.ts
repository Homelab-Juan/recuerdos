import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createCollection: vi.fn(),
  openDatabase: vi.fn(),
  createPersistence: vi.fn(),
  queryCollectionOptions: vi.fn(),
  persistedCollectionOptions: vi.fn(),
  coordinatorConstructor: vi.fn(),
  queryClientConstructor: vi.fn(),
}));

vi.mock('@tanstack/db', () => ({ createCollection: mocks.createCollection }));
vi.mock('@tanstack/query-db-collection', () => ({ queryCollectionOptions: mocks.queryCollectionOptions }));
vi.mock('@tanstack/query-core', () => ({ QueryClient: mocks.queryClientConstructor }));
vi.mock('@tanstack/browser-db-sqlite-persistence', () => ({
  BrowserCollectionCoordinator: mocks.coordinatorConstructor,
  createBrowserWASQLitePersistence: mocks.createPersistence,
  openBrowserWASQLiteOPFSDatabase: mocks.openDatabase,
  persistedCollectionOptions: mocks.persistedCollectionOptions,
}));

import {
  initTraining,
  persistTrainingLastRefreshed,
  readTrainingLastRefreshed,
  TRAINING_PLANS_COLLECTION_ID,
  TRAINING_DOC_WORKOUTS_COLLECTION_ID,
  TRAINING_SCHEMA_VERSION,
  TRAINING_WORKOUTS_COLLECTION_ID,
} from './store';
import { scopedCoordinatorName, scopedDatabaseName, scopedQueryKey, type PrincipalScope } from '../auth/scoped';

const collections: Array<{
  options: unknown;
  utils: { refetch: ReturnType<typeof vi.fn> };
  preload: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
}> = [];

describe('Training principal-scoped collections', () => {
  let database: { close: ReturnType<typeof vi.fn> };
  let coordinatorDispose: ReturnType<typeof vi.fn>;
  let localStorageItems: Map<string, string>;
  let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    collections.length = 0;
    database = { close: vi.fn().mockResolvedValue(undefined) };
    coordinatorDispose = vi.fn();
    localStorageItems = new Map();
    storage = {
      getItem: vi.fn((key: string) => localStorageItems.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { localStorageItems.set(key, value); }),
    };

    mocks.openDatabase.mockResolvedValue(database);
    mocks.createPersistence.mockReturnValue({ persistence: true });
    mocks.queryCollectionOptions.mockImplementation((options: unknown) => options);
    mocks.persistedCollectionOptions.mockImplementation((options: unknown) => ({
      ...(options as Record<string, unknown>),
      isPersisted: true,
    }));
    mocks.coordinatorConstructor.mockImplementation(function (options: unknown) {
      return { options, dispose: coordinatorDispose };
    });
    mocks.queryClientConstructor.mockImplementation(function () {
      return {};
    });
    mocks.createCollection.mockImplementation((options: unknown) => {
      const collection = {
        options,
        utils: { refetch: vi.fn().mockResolvedValue(undefined) },
        preload: vi.fn().mockResolvedValue(undefined),
        cleanup: vi.fn().mockResolvedValue(undefined),
      };
      collections.push(collection);
      return collection;
    });

    vi.stubGlobal('navigator', {
      onLine: true,
      storage: { persist: vi.fn().mockResolvedValue(true) },
    });
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pins stable collection contracts and scopes OPFS, coordination, and query keys by principal', async () => {
    const scope: PrincipalScope = { userId: 'alice', householdId: 'household-a' };
    const runtime = await initTraining(scope);

    expect(TRAINING_WORKOUTS_COLLECTION_ID).toBe('recuerdos-training-workouts-v1');
    expect(TRAINING_PLANS_COLLECTION_ID).toBe('recuerdos-training-plans-v1');
    expect(TRAINING_DOC_WORKOUTS_COLLECTION_ID).toBe('recuerdos-training-doc-workouts-v1');
    expect(TRAINING_SCHEMA_VERSION).toBe(1);
    expect(runtime.persisted).toBe(true);
    expect(mocks.openDatabase).toHaveBeenCalledWith({ databaseName: scopedDatabaseName(scope, 'training-v1') });
    expect(mocks.coordinatorConstructor).toHaveBeenCalledWith({ dbName: `${scopedCoordinatorName(scope)}-training` });
    expect(mocks.createPersistence).toHaveBeenCalledWith({ database, coordinator: expect.anything() });

    expect(mocks.queryCollectionOptions).toHaveBeenNthCalledWith(1, expect.objectContaining({
      id: TRAINING_WORKOUTS_COLLECTION_ID,
      queryKey: scopedQueryKey(scope, 'training-workouts'),
      getKey: expect.any(Function),
      queryFn: expect.any(Function),
    }));
    expect(mocks.queryCollectionOptions).toHaveBeenNthCalledWith(2, expect.objectContaining({
      id: TRAINING_PLANS_COLLECTION_ID,
      queryKey: scopedQueryKey(scope, 'training-plans'),
    }));
    expect(mocks.queryCollectionOptions).toHaveBeenNthCalledWith(3, expect.objectContaining({
      id: TRAINING_DOC_WORKOUTS_COLLECTION_ID,
      queryKey: scopedQueryKey(scope, 'training-doc-workouts'),
      getKey: expect.any(Function),
      queryFn: expect.any(Function),
    }));
    expect(mocks.queryCollectionOptions.mock.calls[0][0].queryKey).not.toEqual(
      scopedQueryKey({ userId: 'bob', householdId: 'household-a' }, 'training-workouts'),
    );
    expect(mocks.persistedCollectionOptions).toHaveBeenCalledTimes(3);
    expect(mocks.persistedCollectionOptions).toHaveBeenCalledWith(expect.objectContaining({
      schemaVersion: TRAINING_SCHEMA_VERSION,
      initialRender: { strategy: 'network-first', networkTimeoutMs: 2_000 },
    }));

    expect(await runtime.refresh()).toBe(true);
    await runtime.preload();
    expect(collections).toHaveLength(3);
    expect(collections.every((collection) => collection.utils.refetch.mock.calls.length === 1)).toBe(true);
    expect(collections.every((collection) => collection.preload.mock.calls.length === 1)).toBe(true);

    await runtime.dispose();
    expect(collections.every((collection) => collection.cleanup.mock.calls.length === 1)).toBe(true);
    expect(coordinatorDispose).toHaveBeenCalledOnce();
    expect(database.close).toHaveBeenCalledOnce();
    expect(await runtime.refresh()).toBe(false);
  });

  it('falls back to memory-only collections when OPFS is unavailable and respects offline reads', async () => {
    mocks.openDatabase.mockRejectedValue(new Error('OPFS unavailable'));
    const runtime = await initTraining({ userId: 'alice', householdId: 'household-a' });

    expect(runtime.persisted).toBe(false);
    expect(mocks.openDatabase).toHaveBeenCalledTimes(2);
    expect(mocks.persistedCollectionOptions).not.toHaveBeenCalled();
    expect(mocks.coordinatorConstructor).not.toHaveBeenCalled();

    vi.stubGlobal('navigator', { onLine: false });
    expect(await runtime.refresh()).toBe(false);
    expect(collections.every((collection) => collection.utils.refetch.mock.calls.length === 0)).toBe(true);
    await runtime.dispose();
    expect(collections.every((collection) => collection.cleanup.mock.calls.length === 1)).toBe(true);
    expect(database.close).not.toHaveBeenCalled();
  });

  it('keeps freshness metadata principal-scoped and tolerates invalid or unavailable local storage', () => {
    const alice: PrincipalScope = { userId: 'alice', householdId: 'household-a' };
    const bob: PrincipalScope = { userId: 'bob', householdId: 'household-a' };
    const timestamp = '2026-12-26T14:00:00.000Z';

    expect(readTrainingLastRefreshed(alice)).toBeNull();
    persistTrainingLastRefreshed(alice, timestamp);
    expect(readTrainingLastRefreshed(alice)).toBe(timestamp);
    expect(readTrainingLastRefreshed(bob)).toBeNull();

    storage.setItem.mockImplementationOnce(() => { throw new Error('storage denied'); });
    expect(() => persistTrainingLastRefreshed(bob, timestamp)).not.toThrow();
    storage.getItem.mockReturnValueOnce('not-a-date');
    expect(readTrainingLastRefreshed(bob)).toBeNull();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('storage denied'); }, setItem: () => { throw new Error('storage denied'); } });
    expect(readTrainingLastRefreshed(alice)).toBeNull();
    expect(() => persistTrainingLastRefreshed(alice, timestamp)).not.toThrow();
  });
});
