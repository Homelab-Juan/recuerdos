import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { collectAllPaginated } from "../paginate";

// ── Unified sharing core ──────────────────────────────────────────────
//
// A `share_grants` row is a single bilateral grant: `ownerId` shares one
// resource (`domain`/`resourceType`/`resourceId`) with `granteeId`.
// Authorization lives at the resource root; each domain decides what a
// grant makes accessible (see convex/finance/access.ts). Revocation is a
// hard delete. No contracts, traversal, groups, or capabilities.

export const shareResourceValidator = v.object({
  resourceType: v.string(),
  resourceId: v.string(),
});

export type ShareResource = {
  domain: string;
  resourceType: string;
  resourceId: string;
};

/**
 * Invocation-scoped memoization store for grant lists, keyed by
 * `grantee:<granteeId>:<domain>` or `owner:<ownerId>`. Created fresh inside a
 * single getChangesSinceImpl call so a grant list is read at most once per
 * pull invocation and revocations are never served stale across calls.
 */
export type GrantListCache = Map<string, Doc<"share_grants">[]>;
export type GrantListOptions = { paginate?: boolean };

/** All grants where `granteeId` receives access within `domain`. */
export async function listGrantsForGrantee(
  ctx: QueryCtx | MutationCtx,
  granteeId: Id<"users">,
  domain: string,
  cache?: GrantListCache,
  options?: GrantListOptions,
): Promise<Doc<"share_grants">[]> {
  const key = `grantee:${granteeId}:${domain}`;
  if (cache) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const grants = options?.paginate === false
    ? await ctx.db
      .query("share_grants")
      .withIndex("by_grantee_domain", (q: any) => q.eq("granteeId", granteeId).eq("domain", domain))
      .collect()
    : await collectAllPaginated<Doc<"share_grants">>(
      ctx,
      "share_grants",
      "by_grantee_domain",
      (q) => q.eq("granteeId", granteeId).eq("domain", domain),
    );
  if (cache) cache.set(key, grants);
  return grants;
}

/** All grants issued by `ownerId` (any grantee, any domain). */
export async function listGrantsByOwner(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  cache?: GrantListCache,
  options?: GrantListOptions,
): Promise<Doc<"share_grants">[]> {
  const key = `owner:${ownerId}`;
  if (cache) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const grants = options?.paginate === false
    ? await ctx.db
      .query("share_grants")
      .withIndex("by_owner_grantee", (q: any) => q.eq("ownerId", ownerId))
      .collect()
    : await collectAllPaginated<Doc<"share_grants">>(
      ctx,
      "share_grants",
      "by_owner_grantee",
      (q) => q.eq("ownerId", ownerId),
    );
  if (cache) cache.set(key, grants);
  return grants;
}

/** All grants on a specific resource (i.e. every grantee it is shared with). */
export async function listGrantsForResource(
  ctx: QueryCtx | MutationCtx,
  resource: ShareResource,
): Promise<Doc<"share_grants">[]> {
  return collectAllPaginated<Doc<"share_grants">>(
    ctx,
    "share_grants",
    "by_resource",
    (q) =>
      q
        .eq("domain", resource.domain)
        .eq("resourceType", resource.resourceType)
        .eq("resourceId", resource.resourceId),
  );
}

/** The grant matching (owner, grantee, resource) if it exists. */
export async function findGrant(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
  resource: ShareResource,
): Promise<Doc<"share_grants"> | null> {
  const rows = await collectAllPaginated<Doc<"share_grants">>(
    ctx,
    "share_grants",
    "by_owner_resource",
    (q) =>
      q
        .eq("ownerId", ownerId)
        .eq("domain", resource.domain)
        .eq("resourceType", resource.resourceType)
        .eq("resourceId", resource.resourceId),
  );
  return rows.find((row) => row.granteeId === granteeId) ?? null;
}

/** Idempotent grant creation. Returns the existing grant if present. */
export async function createGrant(
  ctx: MutationCtx,
  params: {
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    resource: ShareResource;
  },
): Promise<{ grantId: Id<"share_grants">; created: boolean }> {
  const existing = await findGrant(
    ctx,
    params.ownerId,
    params.granteeId,
    params.resource,
  );
  if (existing) {
    return { grantId: existing._id, created: false };
  }

  const grantId = await ctx.db.insert("share_grants", {
    ownerId: params.ownerId,
    granteeId: params.granteeId,
    domain: params.resource.domain,
    resourceType: params.resource.resourceType,
    resourceId: params.resource.resourceId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return { grantId, created: true };
}

/** Hard-delete a grant (revocation). */
export async function deleteGrant(
  ctx: MutationCtx,
  grantId: Id<"share_grants">,
): Promise<void> {
  await ctx.db.delete(grantId);
}
