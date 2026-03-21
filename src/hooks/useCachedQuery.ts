import { useQuery, type OptionalRestArgsOrSkip } from 'convex/react';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { useEffect, useMemo } from 'react';

import { getItem, setItem } from '@/src/lib/mmkv';

const CACHE_PREFIX = 'convex-cache';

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

export function useCachedQuery<Query extends FunctionReference<'query'>>(
  query: Query,
  ...args: OptionalRestArgsOrSkip<Query>
): Query['_returnType'] | undefined {
  const queryArgs = args[0];
  const isSkipped = queryArgs === 'skip';

  const cacheKey = useMemo(() => {
    if (isSkipped) return undefined;
    return makeCacheKey(query, queryArgs);
  }, [isSkipped, query, queryArgs]);

  const cachedData = useMemo(() => {
    if (!cacheKey) return undefined;
    return getItem<Query['_returnType']>(cacheKey);
  }, [cacheKey]);

  const liveData = useQuery(query, ...args);

  useEffect(() => {
    if (!cacheKey) return;
    if (liveData === undefined) return;
    setItem(cacheKey, liveData);
  }, [cacheKey, liveData]);

  if (isSkipped) return liveData;
  return liveData !== undefined ? liveData : cachedData;
}
