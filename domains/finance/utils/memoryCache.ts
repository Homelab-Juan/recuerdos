type Entry<T> = { value: T; usedAt: number };

/** Small, process-local cache. It is deliberately not backed by AsyncStorage. */
export function createBoundedMemoryCache<T>(maxEntries = 24) {
  const entries = new Map<string, Entry<T>>();
  let clock = 0;

  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entry.usedAt = ++clock;
      return entry.value;
    },
    set(key: string, value: T) {
      entries.set(key, { value, usedAt: ++clock });
      while (entries.size > maxEntries) {
        const oldest = [...entries.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
        if (oldest) entries.delete(oldest[0]);
      }
    },
    clear() { entries.clear(); },
  };
}
