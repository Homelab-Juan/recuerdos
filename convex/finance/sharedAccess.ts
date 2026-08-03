import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  listGrantsForGrantee,
  type GrantListCache,
  type GrantListOptions,
} from "../shared/sharing/grants";
import { FINANCE_DOMAIN, type FinanceResourceType } from "./access";
import type { ScopeArgs } from "./scope";
import {
  buildSharedSnapshotRoot,
  loadCategoryWithDescendants,
  type SharedCategorySnapshot,
  type SharedFinanceSnapshot,
  type SharedSnapshotLoadOptions,
  type SharedSnapshotCache,
  type SharedStoreSnapshot,
} from "./sharedSnapshotRoot";

export type {
  SharedCategorySnapshot,
  SharedFinanceSnapshot,
  SharedSnapshotLoadOptions,
  SharedSnapshotCache,
  SharedStoreSnapshot,
} from "./sharedSnapshotRoot";
export { buildSharedSnapshotRoot, expandCategoryAncestors } from "./sharedSnapshotRoot";

function isSharedMode(scopeArgs: ScopeArgs): boolean {
  // "personal" = owned only, no shared data. Everything else surfaces
  // shared entities.
  return scopeArgs.scope !== "personal";
}

async function loadFinanceGrantsByType(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  resourceType: FinanceResourceType,
  existingGrants?: Doc<"share_grants">[],
): Promise<Doc<"share_grants">[]> {
  const grants = existingGrants ?? await listGrantsForGrantee(ctx, requesterId, FINANCE_DOMAIN);
  const seen = new Set<string>();
  const result: Doc<"share_grants">[] = [];
  for (const grant of grants) {
    if (grant.resourceType !== resourceType) continue;
    const key = `${grant.ownerId}:${grant.resourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(grant);
  }
  return result;
}

/**
 * Full shared snapshots for the requester: one entry per shared root
 * (account / category / store / budget), grouped nowhere — consumers use
 * `collectSharedDocs` to dedupe across them.
 *
 * `cache` is an optional invocation-scoped `SharedSnapshotCache` used by the
 * sync pull path to build each distinct root at most once per
 * `getChangesSinceImpl` call. When omitted (the sharedAccess.ts query
 * consumers: accounts, categories) snapshots are rebuilt fresh every call.
 * `grantCache` avoids re-reading the grantee's grant list once per table
 * branch in the sync pull path.
 */
export async function loadSharedFinanceSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
  cache?: SharedSnapshotCache,
  grantCache?: GrantListCache,
  options?: SharedSnapshotLoadOptions,
): Promise<SharedFinanceSnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = existingGrants ?? await listGrantsForGrantee(
    ctx,
    requesterId,
    FINANCE_DOMAIN,
    grantCache,
    options as GrantListOptions | undefined,
  );
  const snapshots: SharedFinanceSnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    const resourceType = grant.resourceType as FinanceResourceType;
    const rootKey = `${grant.ownerId}:${resourceType}:${grant.resourceId}`;
    if (seenRoots.has(rootKey)) continue;
    seenRoots.add(rootKey);

    // Cache hit → the root was already built by an earlier table branch in
    // this invocation. Cache miss → build once, store, and reuse for the
    // remaining branches. Only successful builds are cached.
    let snapshot: SharedFinanceSnapshot | null | undefined = cache?.get(rootKey);
    if (!snapshot) {
      snapshot = await buildSharedSnapshotRoot(
        ctx,
        grant.ownerId,
        resourceType,
        grant.resourceId,
        options,
      );
      if (snapshot) cache?.set(rootKey, snapshot);
    }
    if (snapshot) snapshots.push(snapshot);
  }

  return snapshots;
}

/** Category-root shared snapshots (category + descendants). */
export async function loadSharedCategorySnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
): Promise<SharedCategorySnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = await loadFinanceGrantsByType(ctx, requesterId, "category", existingGrants);
  const snapshots: SharedCategorySnapshot[] = [];
  for (const grant of grants) {
    const category = await ctx.db.get(grant.resourceId as Id<"finance_categories">);
    if (!category || category.userId !== grant.ownerId) continue;
    const categories = await loadCategoryWithDescendants(ctx, category);
    snapshots.push({ ownerId: grant.ownerId, categories });
  }
  return snapshots;
}

/** Store-root shared snapshots. */
export async function loadSharedStoreSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingGrants?: Doc<"share_grants">[],
): Promise<SharedStoreSnapshot[]> {
  if (!isSharedMode(scopeArgs)) return [];

  const grants = await loadFinanceGrantsByType(ctx, requesterId, "store", existingGrants);
  const snapshots: SharedStoreSnapshot[] = [];
  for (const grant of grants) {
    const store = await ctx.db.get(grant.resourceId as Id<"finance_stores">);
    if (!store || store.userId !== grant.ownerId) continue;
    snapshots.push({ ownerId: grant.ownerId, store });
  }
  return snapshots;
}

/**
 * Dedupe docs reachable through multiple snapshots by `_id`, preserving
 * first-seen order. Mirrors the old helper so per-occurrence accumulators
 * don't multiply a doc by the number of grants that reach it.
 */
export function collectSharedDocs<T extends { _id: string }>(
  snapshots: readonly SharedFinanceSnapshot[],
  selector: (snapshot: SharedFinanceSnapshot) => readonly T[],
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const snapshot of snapshots) {
    for (const doc of selector(snapshot)) {
      if (seen.has(doc._id)) continue;
      seen.add(doc._id);
      result.push(doc);
    }
  }
  return result;
}
