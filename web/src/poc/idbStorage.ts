import type { StorageAdapter } from '@tanstack/offline-transactions';

/**
 * Minimal string key/value StorageAdapter over one named IndexedDB database.
 *
 * Why not the built-in web storage? The executor's default web store is a
 * single shared IndexedDB database, which cannot isolate one principal's
 * queued operations from another's. A per-principal database name gives the
 * namespace isolation the PoC must prove (requirement 11) using the
 * adapter mechanism the official docs prescribe for custom stores.
 *
 * Failures propagate: if IndexedDB is unavailable/blocked, `waitForInit`
 * rejects instead of silently pretending writes are durable.
 */
export function createIdbStorageAdapter(databaseName: string): StorageAdapter {
  const STORE = 'kv';
  let dbPromise: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(STORE);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      });
      // Allow a later retry after a failed open instead of caching rejection.
      dbPromise.catch(() => {
        dbPromise = null;
      });
    }
    return dbPromise;
  }

  async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = fn(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  return {
    get: (key) => run('readonly', (store) => store.get(key) as IDBRequest<string | undefined>).then((v) => v ?? null),
    set: (key, value) => run('readwrite', (store) => store.put(value, key)).then(() => undefined),
    delete: (key) => run('readwrite', (store) => store.delete(key)).then(() => undefined),
    keys: () => run('readonly', (store) => store.getAllKeys()).then((ks) => ks.map(String)),
    clear: () => run('readwrite', (store) => store.clear()).then(() => undefined),
  };
}
