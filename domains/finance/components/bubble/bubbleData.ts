// ── Bubble view — pure data helpers ───────────────────────────────────────
//
// The redesigned bubble view (`BubbleCanvas.tsx`) and the flat pillar
// list view (`PillarListView.tsx`) share the same engine
// (`useBudgetTree`), the same R computation
// (`computeRealizedForPillar` / `computeRealizedForCategoryPillar` in
// `filteredRealized.ts`), and the same drill-in model (a `path`
// of category ids with a synthetic Ingresos anchor at the income
// level). They differ only in presentation: the bubble view renders
// peers spatially around a center with reanimated transitions; the
// pillar view renders them as a flat list.
//
// This file is the bubble view's data layer — the bubble-side
// counterpart of `domains/finance/components/presupuesto/pillarListLogic.ts`.
// The two modules have parallel APIs:
//   - `dataNodesInPillar` ↔ `getVisibleLeafNodes` (filter by pillar)
//   - `computeLeafROverridesByPillar` ↔ `leafRByPillar` (per-pillar R)
//   - `getRootLevelPeers` / `getIncomeLevelPeers` ↔ `getDrillInRows`
//     (rows for a given level)
//
// Extracted as pure functions so they can be unit-tested without
// mounting React. The component in this directory consumes them
// directly.

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import { computeRealizedForCategoryPillar, type RawRecurring, type RawTransaction } from './filteredRealized';
import { treeNodeToBubble, type BubbleNode } from './layout';

export type PillarKind = 'income' | 'expense' | 'savings' | 'investment';

const ROOT_CENTER_COLOR = '#7c9070';
const INGRESOS_ANCHOR_ID = '__income_anchor__';

/**
 * Returns the nodes that should appear as a level's peers in a
 * given pillar. Same shape as the bubble view's previous
 * inline `dataNodesInPillar`, with a new optional `categoryIds`
 * parameter that lets the caller filter by the engine's
 * `*CategoryIds` set (so mixed-pillar categories like
 * "alquiler" — classified as 'income' by their rule, but with
 * expense tx — appear in BOTH the expense and income peer sets
 * with the matching side).
 *
 * - For income/expense, pass `tree.incomeCategoryIds` /
 *   `tree.expenseCategoryIds` so mixed-pillar nodes are included.
 * - For savings/investment, no `categoryIds` is passed — those
 *   pillars don't have the mixed-pillar issue (goals are
 *   classified as savings/investment by their rules).
 *
 * `n.isContainer` is always filtered out (containers like
 * "Gastos" / "Ingresos" are not surfaced as peers — the
 * Ingresos aggregate is the special root center, not a peer).
 * The check for "parent is a container" matches the pillar
 * view's `getVisibleLeafNodes` so both views surface the
 * same top-level leaves.
 */
export function dataNodesInPillar(
  tree: BudgetTree,
  pillar: PillarKind,
  categoryIds?: ReadonlyArray<string>,
): BudgetTreeNode[] {
  return tree.nodes.filter((n) => {
    if (n.isContainer) return false;
    if (categoryIds) {
      if (!categoryIds.includes(n.categoryId)) return false;
    } else {
      if (n.pillar !== pillar) return false;
    }
    if (!n.parentId) return true;
    const parent = tree.byCategoryId[n.parentId];
    return parent?.isContainer === true;
  });
}

/**
 * Per-pillar map of leaf R overrides. For each pillar:
 * - `income`: walks `tree.incomeCategoryIds` and computes the
 *   income R for each. A mixed-pillar category like "alquiler"
 *   gets its income R here (+500 = +450 pending rule + +50 tx).
 * - `expense`: walks `tree.expenseCategoryIds`. The same
 *   "alquiler" gets its expense R here (-10 = -5 + -5).
 * - `savings` / `investment`: walks non-container nodes with the
 *   matching pillar field. These don't have the mixed-pillar
 *   issue (goals are classified by their rule, not by their tx).
 *
 * Used by the bubble view to override the engine's per-node R
 * (which is the SIGNED sum across pillars) with the
 * pillar-scoped R for the peer's list. Mirrors `PillarListView`'s
 * `leafRByPillar` and the same one-source-of-truth pattern as
 * `applyPillarListR` in the pillar view.
 */
export function computeLeafROverridesByPillar(
  tree: BudgetTree,
  transactions: readonly RawTransaction[],
  recurringStatus: { recurring?: readonly RawRecurring[] } | null | undefined,
): Record<PillarKind, Record<string, number>> {
  const result: Record<PillarKind, Record<string, number>> = {
    income: {},
    expense: {},
    savings: {},
    investment: {},
  };
  for (const catId of tree.incomeCategoryIds) {
    result.income[catId] = computeRealizedForCategoryPillar(
      catId,
      'income',
      transactions,
      recurringStatus,
    );
  }
  for (const catId of tree.expenseCategoryIds) {
    result.expense[catId] = computeRealizedForCategoryPillar(
      catId,
      'expense',
      transactions,
      recurringStatus,
    );
  }
  for (const node of tree.nodes) {
    if (node.isContainer || node.childIds.length > 0) continue;
    if (node.pillar === 'savings') {
      result.savings[node.categoryId] = computeRealizedForCategoryPillar(
        node.categoryId,
        'savings',
        transactions,
        recurringStatus,
      );
    } else if (node.pillar === 'investment') {
      result.investment[node.categoryId] = computeRealizedForCategoryPillar(
        node.categoryId,
        'investment',
        transactions,
        recurringStatus,
      );
    }
  }
  return result;
}

/**
 * The root level's peer set. Returns the synthetic pinned
 * slots (Inversiones / Ahorros) plus the expense peers
 * (top-level non-container leaves with at least one expense
 * tx, so mixed-pillar categories like "alquiler" are
 * included). Income categories live in the Ingresos anchor
 * (and become peers when the user drills into it).
 */
export function getRootLevelPeers(
  tree: BudgetTree,
  leafROverridesByPillar: Record<PillarKind, Record<string, number>>,
): { pinned: BubbleNode[]; rest: BubbleNode[] } {
  const investmentNodes = dataNodesInPillar(tree, 'investment');
  const savingsNodes = dataNodesInPillar(tree, 'savings');
  const expenseNodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);

  // Pinned Inversiones / Ahorros slots. Synthetic aggregates
  // of all investment / savings leaves — they are not real
  // category nodes, so they have a reserved slot in band1.
  const pinned: BubbleNode[] = [];
  if (investmentNodes.length > 0) {
    const aggP = investmentNodes.reduce((s, n) => s + n.planned, 0);
    const aggR = investmentNodes.reduce((s, n) => s + n.realized, 0);
    pinned.push({
      id: '__pinned_investment__',
      name: 'finance.budget_investments',
      P: aggP,
      R: aggR,
      sizeAmount: Math.max(aggP, Math.abs(aggR), 1),
      color: '#d9a441',
      hasChildren: false,
      isPinned: true,
      pinnedSlot: 'investment',
    });
  }
  if (savingsNodes.length > 0) {
    const aggP = savingsNodes.reduce((s, n) => s + n.planned, 0);
    const aggR = savingsNodes.reduce((s, n) => s + n.realized, 0);
    pinned.push({
      id: '__pinned_savings__',
      name: 'finance.budget_savings',
      P: aggP,
      R: aggR,
      sizeAmount: Math.max(aggP, Math.abs(aggR), 1),
      color: '#9b8bc4',
      hasChildren: false,
      isPinned: true,
      pinnedSlot: 'savings',
    });
  }

  // Top-level expense categories are the rest of the peers.
  // We pass the engine's `expenseCategoryIds` to the filter so
  // mixed-pillar categories (e.g. "alquiler" — classified as
  // 'income' by its rule but with expense tx) are included in
  // the expense peer set. Their R uses the per-pillar expense
  // override (-10 for alquiler), so the bubble's R matches
  // what the expense popup would show.
  const rest = expenseNodes
    .map((n) => treeNodeToBubble(n))
    .filter((n): n is BubbleNode => n !== null)
    .map((n) => applyBubbleLeafROverride(n, 'expense', leafROverridesByPillar))
    .sort((a, b) => (b.sizeAmount ?? b.P) - (a.sizeAmount ?? a.P));

  return { pinned, rest };
}

/**
 * The income level's peer set, reached by tapping the Ingresos
 * center at the root. Returns every category with at least one
 * income tx (via `tree.incomeCategoryIds`), rendered as
 * `BubbleNode`s. Each peer's R uses the per-pillar **income**
 * override (e.g. +500 for alquiler, matching what the Ingresos
 * popup would show for that category).
 */
export function getIncomeLevelPeers(
  tree: BudgetTree,
  leafROverridesByPillar: Record<PillarKind, Record<string, number>>,
): BubbleNode[] {
  const incomeNodes = dataNodesInPillar(tree, 'income', tree.incomeCategoryIds);
  return incomeNodes
    .map((n) => treeNodeToBubble(n))
    .filter((n): n is BubbleNode => n !== null)
    .map((n) => applyBubbleLeafROverride(n, 'income', leafROverridesByPillar))
    .sort((a, b) => (b.sizeAmount ?? b.P) - (a.sizeAmount ?? a.P));
}

/**
 * Synthetic Ingresos anchor — a `BudgetTreeNode`-shaped value
 * pushed to the canvas's `path` when the user drills into the
 * income level. Its `categoryId` is a sentinel; its `childIds`
 * are the income category ids from the engine, so the canvas's
 * existing drill-in logic can walk them the same way it walks
 * a real node's children.
 *
 * The anchor is `isContainer: true` to reflect that it has no
 * own transactions (it's an aggregate), but the canvas doesn't
 * surface it as a peer (it's the center, never a peer slot).
 */
export function getIncomeAnchorNode(
  tree: BudgetTree,
  totalPlanned: number,
  totalRealized: number,
  name: string,
): BudgetTreeNode {
  return {
    categoryId: INGRESOS_ANCHOR_ID,
    parentId: undefined,
    name,
    color: ROOT_CENTER_COLOR,
    icon: undefined,
    isLeaf: false,
    pillar: 'income',
    planned: totalPlanned,
    realized: totalRealized,
    childIds: tree.incomeCategoryIds,
    isContainer: true,
  };
}

/** Sentinel id used by `getIncomeAnchorNode`. */
export const INGRESOS_ANCHOR_CATEGORY_ID = INGRESOS_ANCHOR_ID;

/**
 * Apply the per-pillar R override to a bubble peer. Mirrors
 * `applyPillarListR` in the pillar view: real leaves (no
 * children) use the override; self-aggregated leaves (with
 * children) skip the override and use the engine's R
 * directly. The list's pillar picks which override map to
 * read from — this is what makes "alquiler" show its expense
 * R (-10) in the expense peer set and its income R (+500) in
 * the income peer set.
 */
export function applyBubbleLeafROverride(
  node: BubbleNode,
  listPillar: PillarKind,
  leafROverridesByPillar: Record<PillarKind, Record<string, number>>,
): BubbleNode {
  if (node.hasChildren) return node;
  const override = leafROverridesByPillar[listPillar]?.[node.id];
  if (override === undefined) return node;
  return { ...node, R: override };
}

/**
 * The pillar of the current level — the "list's pillar" the
 * user is browsing. Drives the popup's filter pillar and the
 * per-pillar R override.
 *
 * - At the root (`path.length === 0`): returns `'expense'`.
 *   The root is the Gastos context — expense categories are
 *   surfaced as peers; the Ingresos center is a special
 *   drillable anchor (handled separately by `handleBubblePress`
 *   in `BubbleCanvas`); Ahorros / Inversiones are pinned
 *   synthetic slots.
 * - At the income level (`path = [ingresosAnchor]`): returns
 *   `'income'` (the anchor's classified pillar).
 * - At a drill-in level (`path = [realNode]`): returns the
 *   real node's classified pillar (e.g. `'expense'` for
 *   `coche`). The active node's pillar is what the user is
 *   looking at.
 *
 * Used to fix the mixed-pillar popup bug: at the root, tapping
 * `alquiler` (an expense peer classified as 'income' by its
 * rule) used to open a popup filtered by 'income' (the peer's
 * classified pillar). With the listPillar, the popup opens
 * filtered by 'expense' (the list's pillar), matching what
 * the flat pillar list does in the same context.
 */
export function getListPillar(
  path: ReadonlyArray<BudgetTreeNode>,
): PillarKind {
  if (path.length === 0) {
    return 'expense';
  }
  const active = path[path.length - 1];
  return active.pillar ?? 'expense';
}

/**
 * The popup state for a leaf-bubble tap. The `pillar` is the
 * listPillar (the level's context), NOT the peer's classified
 * pillar — this is the fix for the mixed-pillar bug. At the
 * root, `alquiler` (a mixed-pillar peer classified as 'income'
 * by its rule) opens with `pillar: 'expense'` (the listPillar),
 * so the popup lists the matching expense transactions
 * (-5, -5) instead of the income ones (+50, +450 pending).
 * Mirrors `getRowAction`'s `'leaf-popup'` branch in the pillar
 * view, which also uses `listPillar` for the popup pillar.
 */
export type LeafPopupState = {
  categoryId: string;
  categoryName: string;
  color: string;
  realized: number;
  planned: number;
  aggregate: false;
  pillar: PillarKind;
};

export function getLeafPopupState(
  node: BubbleNode,
  listPillar: PillarKind,
): LeafPopupState {
  return {
    categoryId: node.id,
    categoryName: node.name,
    color: node.color,
    realized: node.R,
    planned: node.P,
    aggregate: false,
    pillar: listPillar,
  };
}
