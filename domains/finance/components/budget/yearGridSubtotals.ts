// ── Year-grid subtotal computation (pure) ───────────────────────────────────
//
// Extracted from `YearGridView.tsx` and `PlanningYearGrid.tsx` so the
// "visible leaves" summation logic is shared. Both components previously
// implemented the same recursive traversal independently.
//
// The helper sums `planned` and `actualRealized` across the visible
// categories of a pillar for every month in a `BudgetYearGrid`. A
// category is "visible" when it is either a leaf, or a parent whose
// id is in `collapsedParents` (so its aggregate is shown and its
// children are hidden).

import type { Id } from '@/lib/convex/queries';
import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import type { Pillar } from './pillarColors';

const asCategoryId = (id: string): Id<'finance_categories'> =>
  id as Id<'finance_categories'>;

/**
 * Subtotals for one pillar across every month of a year grid,
 * plus the year totals.
 */
export type PillarMonthSubtotals = {
  /** Planned amount per month, in the same order as `grid.months`. */
  planned: number[];
  /** Realized amount per month, in the same order as `grid.months`. */
  actualRealized: number[];
  /** Sum of `planned` across all months. */
  yearPlanned: number;
  /** Sum of `actualRealized` across all months. */
  yearActualRealized: number;
};

/**
 * Compute the visible-leaf subtotals for a single pillar across all
 * months of a year grid.
 *
 * - `node.planned` is summed for every visible leaf (real leaf or
 *   collapsed parent).
 * - `node.actualRealized ?? 0` is summed the same way, so callers that
 *   only need planned can ignore the actualRealized fields.
 * - The traversal mirrors `buildRowLayout`: roots are pillar nodes
 *   whose parent is not present in the month's tree. This ensures the
 *   subtotal is consistent with the rendered rows.
 */
export function computePillarSubtotals(
  grid: BudgetYearGrid,
  pillar: Pillar,
  collapsedParents: ReadonlySet<Id<'finance_categories'>>,
): PillarMonthSubtotals {
  const planned: number[] = [];
  const actualRealized: number[] = [];

  for (const monthKey of grid.months) {
    const tree = grid.byMonth[monthKey];
    if (!tree) {
      planned.push(0);
      actualRealized.push(0);
      continue;
    }

    let plannedSum = 0;
    let actualSum = 0;

    const visit = (node: BudgetTreeNode) => {
      const isParent = node.childIds.length > 0;
      if (isParent) {
        if (collapsedParents.has(asCategoryId(node.categoryId))) {
          // Collapsed parent: count its aggregate, skip children
          // (they would double-count).
          plannedSum += node.planned;
          actualSum += node.actualRealized ?? 0;
          return;
        }
        // Expanded parent: skip the parent (its children will be
        // summed), recurse into children.
        for (const childId of node.childIds) {
          const child = tree.byCategoryId[childId];
          if (child) visit(child);
        }
        return;
      }
      // Leaf: count it.
      plannedSum += node.planned;
      actualSum += node.actualRealized ?? 0;
    };

    // Roots = pillar nodes whose parent is not in the tree.
    for (const n of tree.nodes) {
      if (n.pillar !== pillar) continue;
      const parentId = n.parentId;
      const parentInTree =
        parentId !== undefined && tree.byCategoryId[parentId] !== undefined;
      if (parentInTree) continue;
      visit(n);
    }

    planned.push(plannedSum);
    actualRealized.push(actualSum);
  }

  const yearPlanned = planned.reduce((acc, v) => acc + v, 0);
  const yearActualRealized = actualRealized.reduce((acc, v) => acc + v, 0);

  return {
    planned,
    actualRealized,
    yearPlanned,
    yearActualRealized,
  };
}
