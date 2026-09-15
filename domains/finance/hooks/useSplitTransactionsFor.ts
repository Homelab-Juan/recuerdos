import { useEffect, useMemo, useState } from 'react';

import { splitRepository } from '@/lib/repositories/finance/splitRepository';
import type { SplitItem } from '@/lib/types/finance';

/**
 * Hook-owned split-item read for `TransactionsSheet` (proposal
 * `UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4, option B1a).
 *
 * The sheet keeps its grouping/filtering UI logic locally; the
 * `splitRepository.listByTransactions` read lives here so UI components
 * hold no persistence logic. `listByTransactions([])` resolves to `[]`,
 * so the empty-parent case needs no special-casing.
 */
export function useSplitTransactionsFor(parentIds: readonly string[]): SplitItem[] {
  // Transaction ids (UUIDs / Convex ids) never contain commas, so a
  // comma-joined key is a stable serialization for the effect below.
  const serialized = useMemo(() => parentIds.join(','), [parentIds]);
  const [items, setItems] = useState<SplitItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    // All state updates happen inside the async continuation (never
    // synchronously in the effect body) so this stays a pure
    // external-system subscription.
    void (async () => {
      const ids = serialized === '' ? [] : serialized.split(',');
      const result = await splitRepository.listByTransactions(ids);
      if (!cancelled) setItems(result);
    })();
    return () => { cancelled = true; };
  }, [serialized]);

  return items;
}
