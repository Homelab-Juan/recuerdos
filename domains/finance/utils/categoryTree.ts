// ── Category tree helpers ────────────────────────────────────────────────
//
// The category list is a flat array of rows (each carries its own
// `parentIds: Id[]`). For the picker UI we want a depth-first
// traversal so subcategories render visually nested under their
// parent.

export type FlatCategoryNode<T> = T & { depth: number };

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/**
 * Walks the flat category list as a depth-first tree.
 *
 *   Coche              (depth 0)
 *   ├ Gasolina         (depth 1)
 *   └ ITV              (depth 1)
 *   Alquiler           (depth 0)
 *   Nómina             (depth 0)
 *
 * Roots (no parentIds, or whose parent is missing from the list) come
 * first, sorted by name; siblings are sorted by name too. Cycles and
 * orphans are defensively guarded so the picker never gets stuck in a
 * loop on bad data.
 */
export function flattenCategoryTree<
  T extends { id: K; name: string; parentIds?: readonly K[] | null | undefined },
  K = string,
>(categories: readonly T[]): FlatCategoryNode<T>[] {
  const byId = new Map<K, T>();
  for (const c of categories) byId.set(c.id, c);

  const childrenByParent = new Map<K, T[]>();
  for (const c of categories) {
    const parents = c.parentIds ?? [];
    if (parents.length === 0) continue;
    const parentId = parents[0];
    if (!byId.has(parentId)) continue;
    const list = childrenByParent.get(parentId) ?? [];
    list.push(c);
    childrenByParent.set(parentId, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => collator.compare(a.name, b.name));
  }

  const roots = categories
    .filter((c) => {
      const parents = c.parentIds ?? [];
      if (parents.length === 0) return true;
      return !byId.has(parents[0]);
    })
    .slice()
    .sort((a, b) => collator.compare(a.name, b.name));

  const out: FlatCategoryNode<T>[] = [];
  const seen = new Set<K>();
  const visit = (node: T, depth: number) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    out.push({ ...node, depth });
    const children = childrenByParent.get(node.id);
    if (!children) return;
    for (const child of children) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);

  // Defensive: append any rows the tree walk missed (e.g. a cycle root
  // that wasn't classified as a root because its parentId pointed back
  // at itself). They render as flat depth-0 rows so the user can still
  // pick them.
  for (const c of categories) {
    if (!seen.has(c.id)) {
      out.push({ ...c, depth: 0 });
    }
  }
  return out;
}
