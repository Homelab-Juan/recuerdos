import { useEffect, useSyncExternalStore } from 'react';

export type QueryRuntimeOptions = {
  enabled?: boolean;
  scopes?: readonly string[];
  userId?: string;
  staleTimeMs?: number;
  /** Inactive-entry retention; defaults to five minutes. Active subscribers are never evicted. */
  retentionMs?: number;
};

export type QueryPrewarmJob<T = unknown> = {
  key: string;
  loader: () => Promise<T>;
  options?: QueryRuntimeOptions;
};

export type QueryPrewarmOptions = {
  /** Maximum number of SQLite reads started by this warm-up batch. */
  concurrency?: number;
};

export type QuerySnapshot<T> = {
  data?: T;
  error?: unknown;
  updatedAt: number;
  isRefreshing: boolean;
};

type Entry<T> = {
  key: string;
  scopes: readonly string[];
  userId?: string;
  loader?: () => Promise<T>;
  snapshot?: QuerySnapshot<T>;
  inFlight?: Promise<T>;
  generation: number;
  needsRefresh: boolean;
  listeners: Set<() => void>;
  touchedAt: number;
  retentionMs: number;
};

const MAX_ENTRIES = 100;
/** Entries without subscribers are retained for this long by default. */
const DEFAULT_RETENTION_MS = 5 * 60 * 1000;
const entries = new Map<string, Entry<unknown>>();

function getEntry<T>(key: string, options?: QueryRuntimeOptions): Entry<T> {
  let entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) {
    entry = {
      key,
      scopes: options?.scopes ?? [],
      userId: options?.userId,
      generation: 0,
      needsRefresh: false,
      listeners: new Set(),
      touchedAt: Date.now(),
      retentionMs: options?.retentionMs ?? DEFAULT_RETENTION_MS,
    };
    entries.set(key, entry as Entry<unknown>);
  }
  entry.touchedAt = Date.now();
  return entry;
}

function notify<T>(entry: Entry<T>) {
  entry.touchedAt = Date.now();
  for (const listener of entry.listeners) listener();
}

function evict(now = Date.now()) {
  for (const [key, entry] of entries) {
    // Active subscribers own their entry. Evicting it would leave them
    // subscribed to an object that can no longer receive updates.
    if (!entry.listeners.size && now - entry.touchedAt >= entry.retentionMs) entries.delete(key);
  }
  while (entries.size > MAX_ENTRIES) {
    const oldest = [...entries.values()]
      .filter((entry) => !entry.listeners.size)
      .sort((a, b) => a.touchedAt - b.touchedAt)[0];
    if (!oldest) return;
    entries.delete(oldest.key);
  }
}

function refresh<T>(entry: Entry<T>, loader: () => Promise<T>): Promise<T> {
  if (entry.inFlight) return entry.inFlight;
  entry.needsRefresh = false;
  const generation = ++entry.generation;
  entry.loader = loader;
  entry.snapshot = { ...entry.snapshot, updatedAt: entry.snapshot?.updatedAt ?? 0, isRefreshing: true };
  notify(entry);
  const promise = loader().then((data) => {
    if (entry.generation === generation) {
      entry.snapshot = { data, updatedAt: Date.now(), isRefreshing: false };
      notify(entry);
    }
    return data;
  }).catch((error) => {
    if (entry.generation === generation) {
      entry.snapshot = { ...entry.snapshot, error, updatedAt: entry.snapshot?.updatedAt ?? 0, isRefreshing: false };
      notify(entry);
    }
    throw error;
  });
  entry.inFlight = promise;
  promise.then(() => {
    if (entry.inFlight === promise) {
      entry.inFlight = undefined;
      if (entry.needsRefresh && entry.listeners.size && entry.loader) {
        entry.needsRefresh = false;
        void refresh(entry, entry.loader).catch(() => undefined);
      }
    }
  }, () => {
    if (entry.inFlight === promise) {
      entry.inFlight = undefined;
      if (entry.needsRefresh && entry.listeners.size && entry.loader) {
        entry.needsRefresh = false;
        void refresh(entry, entry.loader).catch(() => undefined);
      }
    }
  });
  return promise;
}

export const queryRuntime = {
  getSnapshot<T>(key: string): QuerySnapshot<T> | undefined {
    return entries.get(key)?.snapshot as QuerySnapshot<T> | undefined;
  },

  fetch<T>(key: string, loader: () => Promise<T>, options: QueryRuntimeOptions = {}): Promise<T> {
    const entry = getEntry<T>(key, options);
    entry.scopes = options.scopes ?? entry.scopes;
    entry.userId = options.userId ?? entry.userId;
    entry.retentionMs = options.retentionMs ?? entry.retentionMs;
    entry.loader = loader;
    const staleTime = options.staleTimeMs ?? 0;
    if (entry.snapshot && Date.now() - entry.snapshot.updatedAt < staleTime) {
      return Promise.resolve(entry.snapshot.data as T);
    }
    evict();
    return refresh(entry, loader);
  },

  /** Publish an optimistic/local value without starting a SQLite read. */
  setData<T>(key: string, data: T, options: QueryRuntimeOptions = {}) {
    const entry = getEntry<T>(key, options);
    entry.scopes = options.scopes ?? entry.scopes;
    entry.userId = options.userId ?? entry.userId;
    entry.snapshot = { data, updatedAt: Date.now(), isRefreshing: entry.inFlight !== undefined };
    notify(entry);
  },

  /**
   * Warm local data without mounting a screen or subscribing a consumer.
   *
   * Warm-up is deliberately bounded: callers can schedule likely-next
   * resources without turning navigation into an eager all-screen read. Each
   * job still goes through fetch(), so an active subscriber or another warm-up
   * request shares the same in-flight promise.
   */
  async prewarm(
    jobs: readonly QueryPrewarmJob[],
    { concurrency = 1 }: QueryPrewarmOptions = {},
  ): Promise<void> {
    if (jobs.length === 0) return;
    const workerCount = Math.max(1, Math.min(Math.floor(concurrency) || 1, jobs.length));
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < jobs.length) {
        const job = jobs[nextIndex++];
        try {
          await this.fetch(job.key, job.loader, job.options);
        } catch {
          // A warm read is opportunistic. The visible hook owns error state;
          // one unavailable warm resource must not cancel the rest of the
          // batch.
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  },

  subscribe(key: string, listener: () => void): () => void {
    const entry = getEntry(key);
    entry.listeners.add(listener);
    return () => entry.listeners.delete(listener);
  },

  invalidate(filter: { scopes?: readonly string[]; key?: string } = {}) {
    for (const entry of entries.values()) {
      if (filter.key && entry.key !== filter.key) continue;
      if (filter.scopes && !filter.scopes.some((scope) => entry.scopes.includes(scope))) continue;
      entry.generation++;
      entry.needsRefresh = true;
      if (entry.snapshot) entry.snapshot = { ...entry.snapshot, updatedAt: 0 };
      notify(entry);
      if (!entry.inFlight && entry.listeners.size && entry.loader) {
        entry.needsRefresh = false;
        void refresh(entry, entry.loader).catch(() => undefined);
      }
    }
  },

  clearUser(userId: string) {
    for (const [key, entry] of entries) if (entry.userId === userId) entries.delete(key);
  },

  clearAll() {
    // Invalidate the entry objects before removing them. A loader may still
    // settle after logout; its callbacks must not publish into a replacement
    // entry or use stale refresh intent to start another request.
    for (const entry of entries.values()) {
      entry.generation++;
      entry.needsRefresh = false;
      entry.listeners.clear();
      entry.loader = undefined;
      entry.inFlight = undefined;
    }
    entries.clear();
  },
};

export function useQueryRuntime<T>(key: string, loader: () => Promise<T>, options: QueryRuntimeOptions = {}) {
  const snapshot = useSyncExternalStore(
    (listener) => queryRuntime.subscribe(key, listener),
    () => queryRuntime.getSnapshot<T>(key),
    () => queryRuntime.getSnapshot<T>(key),
  );

  useEffect(() => {
    if (options.enabled === false) return;
    void queryRuntime.fetch(key, loader, options).catch(() => undefined);
  // Loaders are commonly closures created by hooks. The cache key is the
  // identity boundary; changing the closure must not restart a read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, options.enabled, options.userId, options.scopes, options.staleTimeMs, options.retentionMs]);

  return snapshot;
}

export function invalidateQueryRuntime(scopes: readonly string[] | string) {
  queryRuntime.invalidate({ scopes: typeof scopes === 'string' ? [scopes] : scopes });
}
