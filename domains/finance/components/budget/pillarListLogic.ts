// ── Pillar list view — pure helpers ────────────────────────────────────────
//
// The pillar list view (`PillarListView` / `PillarCategoryList` /
// `PillarCardsView`) renders a per-pillar list of categories with
// recursive drill-in. The view's correctness depends on four
// pieces of pure logic:
//
//   1. `getDrillInRows`: which rows to show at the current drill
//      path. At the pillar root, the visible top-level leaves
//      (same rule the bubble view's `dataNodesInPillar` uses).
//      At a drill-in view, the base row (current node) + the
//      direct children of the current node, filtered by the
//      list's pillar (so a mixed-pillar child appears in both
//      lists with the matching side only). A self-aggregated
//      leaf (own data + subcategories, e.g. "coche" with
//      Gasolina / Impuesto coche) shows up at the root as a
//      single row; tapping drills in to reveal its children.
//
//   2. `applyPillarListR`: which R value each CHILD row shows.
//      Real leaves (no children) use the per-pillar R override
//      (e.g. a mixed-pillar "alquiler" leaf shows its income R
//      in the Ingresos list and its expense R in the Gastos
//      list). Self-aggregated leaves use the engine's per-node
//      `realized` directly — the engine already aggregates
//      over descendants, and the override (which is
//      direct-tx-only) would undercount. Mirrors the bubble
//      view's `applyLeafROverride`. The BASE row bypasses this
//      helper and uses the engine's R directly (the engine
//      already gives the aggregate for a self-aggregated leaf,
//      and a base row is always a self-aggregated leaf by
//      construction — otherwise the user wouldn't have drilled
//      in).
//
//   3. `getRowAction`: what happens when a row is tapped. The
//      base row opens the aggregated TransactionsSheet
//      (matching the bubble view's center tap). A child row
//      with children drills in (pushes to the path). A child
//      row without children opens the single-category
//      TransactionsSheet.
//
//   4. `countVisibleRows`: how many rows each pillar card
//      displays in its "N categorías" line. Matches the same
//      filter as the root level of `getDrillInRows` so the
//      card and the list stay in sync.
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

export type RowAction =
  | { kind: 'aggregate-popup'; state: RowPopupState }
  | { kind: 'leaf-popup'; state: RowPopupState }
  | { kind: 'drill-in' };

export type DrillInRows = {
  /**
   * The current node of the drill. `undefined` at the pillar
   * root (no drill-in). The base row's tap behavior is always
   * "open aggregated popup" — it's the anchor of the level.
   */
  base: BudgetTreeNode | undefined;
  /**
   * The rows displayed below the base (or all rows at the
   * pillar root). Each child is either a real leaf (tap → leaf
   * popup) or a self-aggregated leaf (tap → drill in).
   */
  children: BudgetTreeNode[];
};

/**
 * Walks `node`'s descendants via `childIds` and returns true if
 * `node` itself or any descendant's `categoryId` is in `set`.
 * Guarded against cycles by the visited set.
 */
function hasDescendantInSet(
  node: BudgetTreeNode,
  tree: BudgetTree,
  set: ReadonlySet<string>,
): boolean {
  if (set.has(node.categoryId)) return true;
  const visited = new Set<string>();
  const stack = [...node.childIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (set.has(id)) return true;
    const child = tree.byCategoryId[id];
    if (child) for (const c of child.childIds) stack.push(c);
  }
  return false;
}

/**
 * Returns the nodes that should appear as rows in a pillar's
 * category list. Mirrors the bubble view's
 * `getRootLevelPeers` / `getIncomeLevelPeers` — preserves the
 * category hierarchy as drillable groups rather than flattening
 * it.
 *
 * - For income/expense: returns **top-level** nodes (no
 *   `parentId`) that have at least one item (own or descendant)
 *   in the pillar's category ID set. A container like "Gastos"
 *   whose only expense activity lives on subcategories still
 *   surfaces as a drillable row. Children of containers are NOT
 *   promoted to root — they are reachable via the parent's
 *   drill-in.
 *
 * - For savings/investment: keeps the previous semantics
 *   (non-container leaves under containers), since these
 *   pillars don't use the mixed-pillar hierarchy.
 */
export function getVisibleLeafNodes(
  tree: BudgetTree,
  pillar: PillarKind,
  pillarCategoryIds?: ReadonlySet<string>,
): BudgetTreeNode[] {
  // Savings/investment: keep current behavior — show non-container
  // leaves whose parent is a container (or no parent). No hierarchy
  // preservation needed (goals are not nested under mixed-pillar
  // parents in practice).
  if (pillar === 'savings' || pillar === 'investment') {
    return tree.nodes.filter((n) => {
      if (n.isContainer) return false;
      if (n.pillar !== pillar) return false;
      if (n.parentId) {
        const parent = tree.byCategoryId[n.parentId];
        if (parent && !parent.isContainer) return false;
      }
      return true;
    });
  }

  // Income/expense: show top-level nodes that have at least one
  // descendant in the pillar's category set. The hierarchy is
  // preserved as drillable groups, matching the bubble view.
  if (!pillarCategoryIds || pillarCategoryIds.size === 0) return [];
  return tree.nodes.filter((n) => {
    if (n.parentId) return false;
    return hasDescendantInSet(n, tree, pillarCategoryIds);
  });
}

/**
 * Returns the rows to display at the given drill-in path.
 *
 * - At the pillar root (`path = []`): `base` is `undefined`,
 *   `children` are the visible top-level leaves (same filter
 *   as `getVisibleLeafNodes`).
 *
 * - At a drill-in view (`path.length > 0`): `base` is the
 *   current node (`tree.byCategoryId[path[last]]`),
 *   `children` are the direct children of the current node
 *   filtered by the list's pillar. A child appears only if it
 *   has at least one item in the list's pillar — so a
 *   mixed-pillar child (e.g. "alquiler" with both income and
 *   expense tx) appears in both lists with the matching side
 *   only, never with an empty popup.
 *
 * If the path references a node that no longer exists in the
 * tree (e.g. a category was deleted), returns `{ base:
 * undefined, children: [] }`. The caller should render an
 * empty state or pop the path.
 */
export function getDrillInRows(
  tree: BudgetTree,
  path: string[],
  pillar: PillarKind,
  pillarCategoryIds?: ReadonlySet<string>,
): DrillInRows {
  if (path.length === 0) {
    return {
      base: undefined,
      children: getVisibleLeafNodes(tree, pillar, pillarCategoryIds),
    };
  }
  const currentId = path[path.length - 1];
  const current = tree.byCategoryId[currentId];
  if (!current) {
    return { base: undefined, children: [] };
  }
  const children = current.childIds
    .map((id) => tree.byCategoryId[id])
    .filter((n): n is BudgetTreeNode => !!n)
    .filter((n) => {
      // Same pillar rule as `getVisibleLeafNodes` — a child
      // appears in the drill-in only if it has at least one
      // item in the list's pillar.
      if (pillarCategoryIds) {
        return pillarCategoryIds.has(n.categoryId);
      }
      return n.pillar === pillar;
    });
  return { base: current, children };
}

/**
 * Picks the R value to display in a CHILD row of the pillar
 * list. The base row of a drill-in view bypasses this helper
 * and uses the engine's `node.realized` directly.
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
 * Determines what happens when a row is tapped.
 *
 * - `role = 'base'` (the current node of the drill): opens
 *   the aggregated TransactionsSheet (own + all descendants,
 *   scoped to the list's pillar). R/P come from the engine's
 *   per-node aggregate, which is the same number the bubble
 *   view's coche bubble shows. The per-pillar override is
 *   intentionally ignored for the base row — the engine's
 *   aggregate is the correct number for an aggregated popup.
 *
 * - `role = 'child'` with children: drills in (pushes the
 *   node's id to the path). No popup.
 *
 * - `role = 'child'` without children: single-category popup
 *   with the per-pillar R override applied (so a mixed-pillar
 *   leaf like "alquiler" shows the matching side).
 */
export function getRowAction(
  node: BudgetTreeNode,
  role: 'base' | 'child',
  listPillar: PillarKind,
  leafROverrides: Readonly<Record<string, number>>,
): RowAction {
  if (role === 'base') {
    return {
      kind: 'aggregate-popup',
      state: {
        categoryId: node.categoryId,
        categoryName: node.name,
        color: node.color ?? '#7c9070',
        realized: node.realized,
        planned: node.planned,
        aggregate: true,
        pillar: listPillar,
      },
    };
  }
  if (node.childIds.length > 0) {
    return { kind: 'drill-in' };
  }
  const override = leafROverrides[node.categoryId];
  return {
    kind: 'leaf-popup',
    state: {
      categoryId: node.categoryId,
      categoryName: node.name,
      color: node.color ?? '#7c9070',
      realized: override ?? node.realized,
      planned: node.planned,
      aggregate: false,
      pillar: listPillar,
    },
  };
}

/**
 * Counts the visible rows per pillar for the pillar cards
 * header ("N categorías"). Same filter as the root level of
 * `getDrillInRows`.
 *
 * - For income/expense: counts **top-level** nodes (no
 *   `parentId`) that have at least one item (own or descendant)
 *   in the pillar's category ID set. Matches the new
 *   `getVisibleLeafNodes` semantics (hierarchy preserved).
 *
 * - For savings/investment: counts non-container leaves whose
 *   parent is a container (or no parent) — same as before,
 *   since goals don't have the mixed-pillar hierarchy issue.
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

  // Savings/investment: keep current leaf-based count (non-container
  // leaves whose parent is a container or no parent). Children of
  // non-container parents (e.g. subgoal under goal) are excluded —
  // they are reachable via the parent's drill-in.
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
  }

  // Income/expense: count top-level nodes that have at least one
  // descendant in the pillar's category set (hierarchy preserved).
  for (const n of tree.nodes) {
    if (n.parentId) continue;
    if (hasDescendantInSet(n, tree, incomeCatIds)) counts.income += 1;
    if (hasDescendantInSet(n, tree, expenseCatIds)) counts.expense += 1;
  }

  return counts;
}
