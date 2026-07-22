// ── Year-grid row layout helper (pure) ──────────────────────────────────────
//
// Extracted from `YearGridView` so the depth-first traversal
// can be unit-tested without mounting React. The component
// uses the same helper to build its row layout; the test
// suite in `yearGrid.test.ts` exercises the helper directly
// for the disclosure + hierarchy behaviour.
//
// The helper is the only place where the year grid decides
// which categories to show, in what order, and at what
// depth. Other pieces (cell rendering, subtotals, keyboard
// navigation) consume the resulting flat list of
// `{ node, depth }` rows.

import type { Id } from '@/lib/convex/queries';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';

/**
 * One row in the year-grid layout. The same shape the
 * component iterates over to render the name column (with
 * `paddingLeft: depth * 16`) and the right pane (one
 * `CategoryRow` per entry). The keyboard navigation's
 * `visibleRowOrder` is the flat list of `node.categoryId`s
 * in the same order.
 */
export type YearGridRow = {
  node: BudgetTreeNode;
  depth: number;
};

/**
 * Depth-first traversal of a pillar's category tree.
 *
 * - Roots = pillar nodes whose visible parent is not in
 *   `shapeByCategoryId`. A "visible parent" is one that
 *   qualified for the shape month; a parent with no data
 *   of its own doesn't make the shape, so its children are
 *   treated as roots.
 * - Parents whose id is in `collapsedParents` are rendered
 *   alone, with no recursion into their children. The
 *   parent row stays visible and shows the engine's
 *   aggregated value across all descendants.
 * - The order of roots, and the order of children within a
 *   parent, follow the iteration order of the input arrays.
 *   The engine builds `tree.nodes` from `categoryById` in
 *   insertion order, which preserves the user's category
 *   creation order.
 *
 * `shapeByCategoryId` is a flat lookup of every node that
 * qualified for the shape month (filtered by
 * `planned > 0 || realized !== 0`). Children of a parent
 * that didn't make the shape are skipped — the parent
 * either had no data of its own (and therefore no
 * descendants were sampled) or it was a non-container that
 * we want hidden anyway. The component recomputes the
 * shape per month; this helper just consumes the
 * already-filtered set.
 */
const asCategoryId = (id: string): Id<'finance_categories'> =>
  id as Id<'finance_categories'>;

export function buildRowLayout(
  pillarNodes: BudgetTreeNode[],
  shapeByCategoryId: Readonly<Record<string, BudgetTreeNode>>,
  collapsedParents: ReadonlySet<Id<'finance_categories'>>,
): YearGridRow[] {
  const result: YearGridRow[] = [];

  const visit = (node: BudgetTreeNode, depth: number) => {
    result.push({ node, depth });
    if (collapsedParents.has(asCategoryId(node.categoryId))) {
      return;
    }
    for (const childId of node.childIds) {
      const child = shapeByCategoryId[childId];
      if (!child) continue;
      visit(child, depth + 1);
    }
  };

  for (const node of pillarNodes) {
    const parentId = node.parentId;
    const parentInShape =
      parentId !== undefined && shapeByCategoryId[parentId] !== undefined;
    if (parentInShape) continue;
    visit(node, 0);
  }

  return result;
}
