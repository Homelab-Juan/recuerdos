import { describe, expect, it } from 'vitest';

import { createBoundedMemoryCache } from './memoryCache';

describe('finance memory cache', () => {
  it('keeps values isolated by caller-provided key and evicts oldest entries', () => {
    const cache = createBoundedMemoryCache<number>(2);
    cache.set('user-a:dashboard:today', 1);
    cache.set('user-b:dashboard:today', 2);
    expect(cache.get('user-a:dashboard:today')).toBe(1);
    cache.set('user-c:dashboard:today', 3);
    expect(cache.get('user-b:dashboard:today')).toBeUndefined();
    expect(cache.get('user-a:dashboard:today')).toBe(1);
  });

  it('allows an empty cached result', () => {
    const cache = createBoundedMemoryCache<number[]>(1);
    cache.set('cycles:user-a', []);
    expect(cache.get('cycles:user-a')).toEqual([]);
  });
});
