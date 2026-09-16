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
// counterpart of `domains/finance/components/budget/pillarListLogic.ts`.
// The two modules have parallel APIs:
//   - `dataNodesInPillar` ↔ `getVisibleLeafNodes` (filter by pillar)
//   - `computeLeafROverridesByPillar` ↔ `leafRByPillar` (per-pillar R)
//   - `getRootLevelPeers` / `getIncomeLevelPeers` ↔ `getDrillInRows`
//     (rows for a given level)
//
// Extracted as pure functions so they can be unit-tested without
// mounting React. The component in this directory consumes them
// directly.

import { applyLeafROverride, hasDescendantInSet } from '../../utils';
import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import { computeRealizedForCategoryPillar, type RawRecurring, type RawTransaction } from './filteredRealized';
import { treeNodeToBubble, type BubbleNode } from './layout';
import { cupcakeBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';

export type PillarKind = 'income' | 'expense' | 'savings' | 'investment';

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
      // When filtering by a pillar-specific set (income/expense),
      // include all matching nodes as flat peers regardless of
      // parent hierarchy. A category like "Nómina" under a
      // non-container parent still surfaces as a peer bubble.
      return true;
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
 * slots (Inversiones / Ahorros) plus the top-level expense
 * peers. Income categories live in the Ingresos anchor (and
 * become peers when the user drills into it).
 *
 * The expense rest set is **top-level** (no `parentId`):
 * a real parent category that the user created as a wrapper
 * (e.g. "Calderon", "Coche" — pure containers with no own
 * data, only subcategory children) is surfaced as a drillable
 * peer here, and its children are NOT promoted to root. The
 * children surface when the user drills into the parent
 * (`BubbleCanvas`'s real-node drill path). A top-level leaf
 * (no children, own expense data) also surfaces here as a
 * non-drillable peer. This replaces the previous "promote
 * children of containers to root" behavior, which flattened
 * every parent-with-subcategories into siblings of its
 * children — the bug report's "flat nesting" symptom.
 *
 * A top-level node is included if it has own expense activity
 * (itself in `expenseCategoryIds`) OR any descendant has
 * expense activity — so a pure-container parent (Calderon)
 * whose only expense descendant is a subcategory still
 * surfaces.
 */
export function getRootLevelPeers(
  tree: BudgetTree,
  leafROverridesByPillar: Record<PillarKind, Record<string, number>>,
  palette: BubblePalette = cupcakeBubble,
): { pinned: BubbleNode[]; rest: BubbleNode[] } {
  const investmentNodes = dataNodesInPillar(tree, 'investment');
  const savingsNodes = dataNodesInPillar(tree, 'savings');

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
      color: palette.investment,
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
      color: palette.savings,
      hasChildren: false,
      isPinned: true,
      pinnedSlot: 'savings',
    });
  }

  // Top-level (no `parentId`) expense-relevant nodes: a real
  // parent with subcategory children (even a pure container
  // like Calderon) drills in; a top-level expense leaf shows
  // as a leaf peer. Children of these nodes are NOT surfaced
  // here — they nest under the parent's drill-in. A node
  // surfaces if it itself has expense activity OR any of its
  // descendants does, so a pure-container parent is included.
  const expenseSet = new Set(tree.expenseCategoryIds);
  const expenseRootNodes = tree.nodes.filter((n) => {
    if (n.parentId) return false; // top-level only — children nest via drill-in
    return hasDescendantInSet(n, tree, expenseSet);
  });
  const rest = expenseRootNodes
    // Scope P/R to the expense pillar so a mixed-pillar parent
    // (e.g. "Calderon" with an income subcategory) shows only its
    // expense side — the income stays inside the Ingresos anchor.
    .map((n) => treeNodeToBubble(n, 'expense', undefined, palette))
    .filter((n): n is BubbleNode => n !== null)
    .map((n) =>
      applyLeafROverride(
        n,
        n.id,
        n.hasChildren,
        leafROverridesByPillar.expense,
        'R',
      ),
    )
    .sort((a, b) => (b.sizeAmount ?? b.P) - (a.sizeAmount ?? a.P));

  return { pinned, rest };
}

/**
 * The peer set for a real-node drill-in level. Walks the
 * active node's `childIds`, but filters to children that
 * belong to the `listPillar` (the level's pillar context,
 * from `getListPillar(path)`): a mixed-pillar parent like
 * "Calderon" (with an expense child Hipoteca and an income
 * child Alquiler Cuenca) shows ONLY the expense child when
 * drilled (listPillar = 'expense'); the income child stays
 * reachable via the Ingresos anchor, consistent with the
 * pillar-isolation rule (bubbles outside Ahorros/Inversiones
 * are expense- or income-only).
 *
 * The pillar is taken from the caller (the level's context),
 * NOT from `activeNode.pillar`: a mixed-pillar parent's engine-
 * assigned pillar is iteration-order-dependent and would make
 * the drill surface the wrong side.
 *
 * For 'expense'/'income' the filter uses the engine's
 * `expenseCategoryIds` / `incomeCategoryIds` sets so mixed-
 * pillar children (a category with both income and expense
 * items) appear in BOTH pillar drills with the matching
 * side's R override (applied by the caller via
 * `applyBubbleLeafROverride`).
 *
 * For 'savings'/'investment' (no mixed-pillar issue) the
 * filter uses `n.pillar === pillar`.
 */
export function getDrillInChildNodes(
  tree: BudgetTree,
  activeNode: BudgetTreeNode,
  listPillar: PillarKind,
): BudgetTreeNode[] {
  const children = activeNode.childIds
    .map((id) => tree.byCategoryId[id])
    .filter((n): n is BudgetTreeNode => !!n);
  if (listPillar === 'expense' || listPillar === 'income') {
    const set =
      listPillar === 'expense'
        ? new Set(tree.expenseCategoryIds)
        : new Set(tree.incomeCategoryIds);
    return children.filter((n) => {
      // Same rule as `getDrillInRows` — a child appears only
      // if it or any descendant has items in the pillar's set,
      // so an intermediate parent (e.g. Gasto → Trabajo →
      // Nómina) is still reachable via drill-in.
      return hasDescendantInSet(n, tree, set);
    });
  }
  return children.filter((n) => n.pillar === listPillar);
}

/**
 * Walks `node`'s descendants via `childIds` and returns true if
 * any descendant's `categoryId` is in `set`. Used by
 * `getRootLevelPeers` to include a pure-container parent (no
 * own expense activity) whose only expense items live on its
 * subcategories. Pure (non-recursive-descendant) traversal —
 * guarded against cycles by the visited set in case of
 * malformed parent pointers.
 */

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
  palette: BubblePalette = cupcakeBubble,
): BubbleNode[] {
  const incomeNodes = dataNodesInPillar(tree, 'income', tree.incomeCategoryIds);
  return incomeNodes
    // Scope P/R to the income pillar (a mixed-pillar category like
    // "alquiler" shows only its income side here).
    .map((n) => treeNodeToBubble(n, 'income', undefined, palette))
    .filter((n): n is BubbleNode => n !== null)
    .map((n) =>
      applyLeafROverride(
        n,
        n.id,
        n.hasChildren,
        leafROverridesByPillar.income,
        'R',
      ),
    )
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
  palette: BubblePalette = cupcakeBubble,
): BudgetTreeNode {
  return {
    categoryId: INGRESOS_ANCHOR_ID,
    parentId: undefined,
    name,
    color: palette.rootCenter,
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
  // The first drill level is reached from the root surface. The
  // root surface is the Gastos (expense) context, unless the
  // first path element is the synthetic Ingresos anchor — then
  // it's the Ingresos (income) context. We DON'T use the tapped
  // node's own classified pillar here: a mixed-pillar parent
  // like "Calderon" (expense Hipoteca + income Alquiler Cuenca)
  // gets its pillar from the engine's first-descendant-with-pillar
  // walk (`budgetTree.ts`), which is iteration-order dependent —
  // a parent could be classified 'income' even though it surfaced
  // in the expense root list (because it has an expense
  // descendant). Using the node's pillar would make the drill
  // show income children, contradicting the pillar-isolation rule.
  // Instead, the listPillar is the ROOT's context (expense) for
  // any real first-level drill, matching the surface the user
  // tapped from.
  const first = path[0];
  if (first.categoryId === INGRESOS_ANCHOR_CATEGORY_ID) {
    return 'income';
  }
  if (path.length === 1) {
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
