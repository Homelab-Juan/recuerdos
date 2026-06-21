// ── Pillar list view — pure helpers ────────────────────────────────────────
//
// The pillar list view (`PillarListView` / `PillarCategoryList` /
// `PillarCardsView`) renders a flat per-pillar list of categories.
// The view's correctness depends on three pieces of pure logic:
//
//   1. `getVisibleLeafNodes`: which nodes show up as rows in the
//      list. Top-level non-container leaves under a container
//      parent (or no parent) — same rule the bubble view's
//      `dataNodesInPillar` uses. A self-aggregated leaf (own data
//      + subcategories, e.g. "coche" with Gasolina / Impuesto
//      coche) shows up here as a single row, NOT its children
//      (which are reachable via the aggregated popup).
//
//   2. `applyPillarListR`: which R value each row shows. Real
//      leaves (no children) use the per-pillar R override
//      (e.g. a mixed-pillar "alquiler" leaf shows its income R
//      in the Ingresos list and its expense R in the Gastos
//      list). Self-aggregated leaves use the engine's per-node
//      `realized` directly — the engine already aggregates
//      over descendants, and the override (which is
//      direct-tx-only) would undercount. Mirrors the bubble
//      view's `applyLeafROverride`.
//
//   3. `getRowPopupState`: what popup to open when a row is
//      tapped. Self-aggregated leaves open the aggregated
//      TransactionsSheet (own + descendants, scoped to the
//      list's pillar). Real leaves open the single-category
//      TransactionsSheet.
//
//   4. `countVisibleRows`: how many rows each pillar card
//      displays in its "N categorías" line. Matches the same
//      filter as `getVisibleLeafNodes` so the card and the list
//      stay in sync.
//
// Extracted as pure functions so they can be unit-tested without
// mounting React. The components in this directory call these
// directly.

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';

export type PillarKind = 'income' | 'expense' | 'savings' | 'investment';

export type RowPopupState = {
  categoryId: string;
  categoryName: string;
  color: string;
  realized: number;
  planned: number;
  aggregate: boolean;
  pillar: PillarKind;
};

/**
 * Returns the nodes that should appear as rows in a pillar's
 * category list. Top-level non-container leaves whose parent
 * is a container (or no parent). Children of non-container
 * parents (e.g. Gasolina under coche) are excluded — they are
 * reachable via the parent's aggregated popup.
 */
export function getVisibleLeafNodes(
  tree: BudgetTree,
  pillar: PillarKind,
  pillarCategoryIds?: ReadonlySet<string>,
): BudgetTreeNode[] {
  return tree.nodes.filter((n) => {
    if (n.isContainer) return false;
    if (pillarCategoryIds) {
      if (!pillarCategoryIds.has(n.categoryId)) return false;
    } else {
      if (n.pillar !== pillar) return false;
    }
    if (n.parentId) {
      const parent = tree.byCategoryId[n.parentId];
      if (parent && !parent.isContainer) return false;
    }
    return true;
  });
}

/**
 * Picks the R value to display in a pillar list row.
 *
 * - Self-aggregated leaves (nodes with children): use the
 *   engine's `node.realized` directly. The engine already
 *   aggregates over descendants, and the per-pillar override
 *   only considers direct tx of the given categoryId — for a
 *   self-aggregated leaf that would undercount (e.g. coche
 *   has -5 direct + -50 via Gasolina + 0 via Impuesto coche,
 *   the override returns -5, the engine returns -55). Mirrors
 *   the bubble view's `applyLeafROverride` skipping
 *   `hasChildren` nodes.
 *
 * - Real leaves (no children): use the per-pillar override
 *   so a mixed-pillar leaf like "alquiler" (+50 income, -5
 *   expense) shows +50 in the Ingresos list and -5 in the
 *   Gastos list, not the engine's signed-sum R of +45.
 */
export function applyPillarListR(
  node: BudgetTreeNode,
  leafROverrides: Readonly<Record<string, number>>,
): BudgetTreeNode {
  const hasChildren = node.childIds.length > 0;
  if (hasChildren) return node;
  const override = leafROverrides[node.categoryId];
  if (override === undefined) return node;
  return { ...node, realized: override };
}

/**
 * Returns the popup state to open when a row is tapped.
 *
 * - Self-aggregated leaves (`aggregate=true`): the popup
 *   widens the category filter to the node + all descendants
 *   (via `TransactionsSheet`'s internal descendant walk) and
 *   is scoped to the list's pillar. R/P come from the engine's
 *   per-node aggregate, which is the same number the bubble
 *   view's coche bubble shows.
 *
 * - Real leaves (`aggregate=false`): single-category popup
 *   with the per-pillar R override applied (so a mixed-pillar
 *   leaf like alquiler shows the matching side).
 */
export function getRowPopupState(
  node: BudgetTreeNode,
  listPillar: PillarKind,
  leafROverrides: Readonly<Record<string, number>>,
): RowPopupState {
  const hasChildren = node.childIds.length > 0;
  if (hasChildren) {
    return {
      categoryId: node.categoryId,
      categoryName: node.name,
      color: node.color ?? '#7c9070',
      realized: node.realized,
      planned: node.planned,
      aggregate: true,
      pillar: listPillar,
    };
  }
  const override = leafROverrides[node.categoryId];
  return {
    categoryId: node.categoryId,
    categoryName: node.name,
    color: node.color ?? '#7c9070',
    realized: override ?? node.realized,
    planned: node.planned,
    aggregate: false,
    pillar: listPillar,
  };
}

/**
 * Counts the visible rows per pillar for the pillar cards
 * header ("N categorías"). Same filter as
 * `getVisibleLeafNodes`. For income/expense a node counts
 * toward the pillar if it appears in the engine's
 * `*CategoryIds` set (so a mixed-pillar category can count
 * for both pillars). For savings/investment the node must
 * have the matching `pillar` field.
 */
export function countVisibleRows(tree: BudgetTree): {
  income: number;
  expense: number;
  savings: number;
  investment: number;
} {
  const incomeCatIds = new Set(tree.incomeCategoryIds);
  const expenseCatIds = new Set(tree.expenseCategoryIds);
  const counts = { income: 0, expense: 0, savings: 0, investment: 0 };

  for (const n of tree.nodes) {
    if (n.isContainer) continue;
    if (n.parentId) {
      const parent = tree.byCategoryId[n.parentId];
      if (parent && !parent.isContainer) continue;
    }
    if (n.pillar === 'savings') {
      counts.savings += 1;
      continue;
    }
    if (n.pillar === 'investment') {
      counts.investment += 1;
      continue;
    }
    if (incomeCatIds.has(n.categoryId)) counts.income += 1;
    if (expenseCatIds.has(n.categoryId)) counts.expense += 1;
  }
  return counts;
}
