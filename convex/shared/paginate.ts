import type { QueryCtx, MutationCtx } from "../_generated/server";

type AnyCtx = QueryCtx | MutationCtx;

/**
 * Collect EVERY document matching an indexed query using Convex's built-in
 * cursor-based pagination (`.paginate()`), replacing `.take(N)` — which
 * silently truncates when the result set exceeds N — and `.collect()` — which
 * loads an unbounded result set in a single read (see the "Only use `.collect`
 * with a small number of results" guidance in the Convex best-practices docs).
 *
 * ## Why this is complete
 *
 * Convex appends `_creationTime` + the document `_id` to every index, so
 * pagination over any index range is gap-less and non-overlapping: each page
 * starts exactly where the previous one ended, and `isDone` is true only after
 * the last matching document. Looping on `continueCursor` therefore returns
 * every matching document exactly once.
 *
 * ## Consistency model
 *
 * Within a single Convex function invocation, reads run against a stable
 * snapshot (queries and mutations are serializable/snapshot-isolated), so no
 * document can be inserted, updated, or deleted "mid-pagination" from this
 * loop's perspective. The loop sees one consistent snapshot regardless of how
 * many pages it takes — there is no torn read. If concurrent writes force a
 * reactive query to re-execute, the whole function re-runs against a fresh
 * snapshot and produces a fresh complete set; it never mixes two snapshots.
 *
 * ## Scope
 *
 * This is a server-internal fetch-all primitive used by the shared-snapshot
 * loaders (Finding #9). It does NOT introduce a wire-protocol cursor — callers
 * keep receiving complete arrays. The sync engine's own `getChangesSinceImpl`
 * continues to page those arrays to the client via its `{ tableIndex, offset }`
 * cursor (an orthogonal pagination layer).
 */
export async function collectAllPaginated<
  T extends { _id: string },
>(
  ctx: AnyCtx,
  tableName: Parameters<AnyCtx["db"]["query"]>[0],
  index: string,
  indexRange: (q: any) => any,
  opts: { order?: "asc" | "desc"; pageSize?: number } = {},
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 200;
  const out: T[] = [];
  let paginationOpts: { numItems: number; cursor: string | null } = {
    numItems: pageSize,
    cursor: null,
  };
  while (true) {
    // `tableName` is a non-literal union, so TypeScript can't resolve the
    // per-table generic that narrows `withIndex`'s index names to this table's
    // declared indexes. `any` keeps this helper callable from both reader and
    // writer contexts; the table/index names are validated by Convex at
    // runtime against the schema.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = (ctx.db.query as any)(tableName).withIndex(index, indexRange);
    if (opts.order) query = query.order(opts.order);
    const { page, continueCursor, isDone } = await query.paginate(paginationOpts);
    out.push(...(page as T[]));
    if (isDone) break;
    paginationOpts = { numItems: pageSize, cursor: continueCursor };
  }
  return out;
}
