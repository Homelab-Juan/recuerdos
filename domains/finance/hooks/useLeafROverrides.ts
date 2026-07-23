import { useMemo } from 'react'

import type { BudgetTree } from './useBudgetTree'
import { computeLeafROverridesByPillar, type PillarKind } from '../components/bubble/bubbleData'
import type { RawRecurring, RawTransaction } from '../components/bubble/filteredRealized'

/**
 * Shared per-pillar leaf R override hook.
 *
 * Replaces the duplicated inline `useMemo` implementations in
 * `BubbleCanvas` and `PillarListView`. Both computed the exact same
 * map by calling `computeLeafROverridesByPillar` (bubbleData.ts) —
 * this hook unifies them into a single call site.
 *
 * Returns `Record<PillarKind, Record<string, number>>` — the per-pillar
 * map of categoryId → pillar-scoped R. When `tree` is null (still
 * loading), returns empty maps for all pillars.
 *
 * The `recurringStatus` parameter accepts the same shape both
 * components previously passed: `{ recurring?: RawRecurring[] } | undefined`.
 */
export function useLeafROverrides(
  tree: BudgetTree | null | undefined,
  transactions: readonly RawTransaction[],
  recurringStatus: { recurring?: readonly RawRecurring[] } | null | undefined,
): Record<PillarKind, Record<string, number>> {
  return useMemo(
    () =>
      tree
        ? computeLeafROverridesByPillar(tree, transactions, recurringStatus)
        : ({ income: {}, expense: {}, savings: {}, investment: {} } as Record<
            PillarKind,
            Record<string, number>
          >),
    [tree, transactions, recurringStatus],
  )
}
