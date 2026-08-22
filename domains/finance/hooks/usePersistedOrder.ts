import { getItem, setItem } from '@/lib/kvStore';
import { useCallback, useMemo, useState } from 'react';

/**
 * Persisted order for a list of items (backed by `@/lib/kvStore`).
 * Items known in the saved order keep that order.
 * New items (not yet in the saved list) appear **first**,
 * preserving their relative order from the source array.
 */
export function usePersistedOrder<T>(
  storageKey: string,
  items: T[],
  getId: (item: T) => string,
): {
  sorted: T[];
  setOrder: (orderedKeys: string[]) => void;
} {
  const [savedOrder, setSavedOrder] = useState<string[] | undefined>(() =>
    getItem<string[]>(storageKey),
  );

  const sorted = useMemo(() => {
    if (!savedOrder) return items;
    const rank = new Map(savedOrder.map((id, i) => [id, i]));
    const placed: (T | undefined)[] = [];
    const unplaced: T[] = [];
    for (const item of items) {
      const id = getId(item);
      const idx = rank.get(id);
      if (idx !== undefined) {
        placed[idx] = item;
      } else {
        unplaced.push(item);
      }
    }
    return [...unplaced, ...placed.filter(Boolean)] as T[];
  }, [items, savedOrder, getId]);

  const setOrder = useCallback(
    (orderedKeys: string[]) => {
      setSavedOrder(orderedKeys);
      setItem<string[]>(storageKey, orderedKeys);
    },
    [storageKey],
  );

  return { sorted, setOrder };
}
