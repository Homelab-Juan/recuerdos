import { useQuery, type OptionalRestArgsOrSkip } from 'convex/react';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { useEffect, useMemo } from 'react';

import { getItem, removeItem, setItem } from '@/lib/kvStore';

const CACHE_PREFIX = 'convex-cache';
const SHORT_TTL_MS = 15 * 60 * 1000;
const LONG_TTL_MS = 24 * 60 * 60 * 1000;

type CachedEnvelope<T> = {
  value: T;
  cachedAt: number;
};

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, nestedValue) => {
    if (nestedValue === null || Array.isArray(nestedValue) || typeof nestedValue !== 'object') {
      return nestedValue;
    }

    return Object.keys(nestedValue as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, itemKey) => {
        acc[itemKey] = (nestedValue as Record<string, unknown>)[itemKey];
        return acc;
      }, {});
  });
}

function makeCacheKey<Query extends FunctionReference<'query'>>(
  query: Query,
  args: Query['_args'] | undefined,
): string {
  const queryName = getFunctionName(query);
  const serializedArgs = stableStringify(args ?? {});
  return `${CACHE_PREFIX}:${queryName}:${serializedArgs}`;
}

function resolveCacheTtlMs(queryName: string): number {
  if (queryName === 'health:getSetupState' || queryName === 'health:getReferenceData') {
    return LONG_TTL_MS;
  }
  return SHORT_TTL_MS;
}

function readCacheValue<T>(key: string, ttlMs: number): T | undefined {
  const payload = getItem<CachedEnvelope<T> | T>(key);
  if (payload === undefined) return undefined;

  if (
    typeof payload === 'object' &&
    payload !== null &&
    'cachedAt' in payload &&
    'value' in payload &&
    typeof (payload as { cachedAt: unknown }).cachedAt === 'number'
  ) {
    const envelope = payload as CachedEnvelope<T>;
    if (Date.now() - envelope.cachedAt > ttlMs) {
      removeItem(key);
      return undefined;
    }
    return envelope.value;
  }

  return payload as T;
}

export function useCachedQuery<Query extends FunctionReference<'query'>>(
  query: Query,
  ...args: OptionalRestArgsOrSkip<Query>
): Query['_returnType'] | undefined {
  const queryArgs = args[0];
  const isSkipped = queryArgs === 'skip';
  const queryName = getFunctionName(query);
  const ttlMs = resolveCacheTtlMs(queryName);

  const cacheKey = useMemo(() => {
    if (isSkipped) return undefined;
    return makeCacheKey(query, queryArgs);
  }, [isSkipped, query, queryArgs]);

  const cachedData = useMemo(() => {
    if (!cacheKey) return undefined;
    return readCacheValue<Query['_returnType']>(cacheKey, ttlMs);
  }, [cacheKey, ttlMs]);

  const liveData = useQuery(query, ...args);

  useEffect(() => {
    if (!cacheKey) return;
    if (liveData === undefined) return;
    setItem<CachedEnvelope<Query['_returnType']>>(cacheKey, {
      value: liveData,
      cachedAt: Date.now(),
    });
  }, [cacheKey, liveData]);

  if (isSkipped) return liveData;
  return liveData !== undefined ? liveData : cachedData;
}
