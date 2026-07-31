// ── Shared budget calculation utilities ───────────────────────────────────
//
// Pure helpers used by both the bubble view (BubbleCanvas) and
// the pillar list view (PillarListView). Keeping them here
// prevents the two views from drifting.

import type { BudgetTree, BudgetTreeNode } from '../hooks/useBudgetTree';

/**
 * Apply a per-leaf R override to a node.
 *
 * - If the node has children (is an aggregate), it is returned
 *   unchanged. The engine already aggregates descendants, so the
 *   per-leaf override (which only considers direct items) would
 *   undercount.
 * - If the node is a real leaf and an override exists for its
 *   id, a shallow copy is returned with the R field set to the
 *   override.
 * - If no override exists, the node is returned unchanged.
 *
 * `id` and `hasChildren` are passed explicitly because the two
 * consumers use different node types (`BubbleNode` uses `id` and
 * `hasChildren`; `BudgetTreeNode` uses `categoryId` and
 * `childIds`). This keeps the function generic and fully
 * type-safe.
 */
export function applyLeafROverride<T extends object, K extends keyof T>(
  node: T,
  id: string,
  hasChildren: boolean,
  leafROverrides: Readonly<Record<string, number>>,
  rField: K,
): T {
  if (hasChildren) return node;
  const override = leafROverrides[id];
  if (override === undefined) return node;
  return { ...node, [rField]: override } as T;
}

/**
 * Returns a shallow copy of `node` whose `planned`/`realized` are
 * scoped to a single pillar (via the engine's per-node `byPillar`).
 *
 * The engine's raw `planned`/`realized` are the SIGNED cross-pillar
 * sum over descendants, so a mixed-pillar parent (an expense parent
 * with an income subcategory) would otherwise show the net in an
 * expense-only context. The view layers call this with
 * `byPillar[listPillar]` — the pillar the user is browsing — so an
 * outer bubble, a drill-in row, or a popup shows only the matching
 * side.
 *
 * Falls back to the raw node when `byPillar` is absent (e.g. test
 * fixtures that predate the field).
 */
export function scopedNode(
  node: BudgetTreeNode,
  pillar: 'income' | 'expense' | 'savings' | 'investment',
): BudgetTreeNode {
  const scoped = node.byPillar?.[pillar];
  if (!scoped) return node;
  return { ...node, planned: scoped.planned, realized: scoped.realized };
}

/**
 * Walks `node`'s descendants via `childIds` and returns true if
 * `node` itself or any descendant's `categoryId` is in `set`.
 * Guarded against cycles by the visited set.
 *
 * Used by both the bubble and pillar-list views to decide
 * whether a top-level parent should be surfaced when its only
 * matching items live on subcategories.
 */
export function hasDescendantInSet(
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

