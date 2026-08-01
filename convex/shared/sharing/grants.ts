import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { warnIfTruncated } from "../log";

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

// Bounds every grant read. A single user is never expected to hold or
// issue more than a few hundred grants; this keeps the queries bounded.
const MAX_GRANTS = 500;

/** All grants where `granteeId` receives access within `domain`. */
export async function listGrantsForGrantee(
  ctx: QueryCtx | MutationCtx,
  granteeId: Id<"users">,
  domain: string,
): Promise<Doc<"share_grants">[]> {
  const rows = await ctx.db
    .query("share_grants")
    .withIndex("by_grantee_domain", (q) =>
      q.eq("granteeId", granteeId).eq("domain", domain),
    )
    .take(MAX_GRANTS);
  warnIfTruncated({
    limit: MAX_GRANTS,
    rowsLength: rows.length,
    event: "grants_forGrantee_truncated",
    context: { granteeId, domain },
  });
  return rows;
}

/** All grants issued by `ownerId` (any grantee, any domain). */
export async function listGrantsByOwner(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
): Promise<Doc<"share_grants">[]> {
  const rows = await ctx.db
    .query("share_grants")
    .withIndex("by_owner_grantee", (q) => q.eq("ownerId", ownerId))
    .take(MAX_GRANTS);
  warnIfTruncated({
    limit: MAX_GRANTS,
    rowsLength: rows.length,
    event: "grants_byOwner_truncated",
    context: { ownerId },
  });
  return rows;
}

/** All grants on a specific resource (i.e. every grantee it is shared with). */
export async function listGrantsForResource(
  ctx: QueryCtx | MutationCtx,
  resource: ShareResource,
): Promise<Doc<"share_grants">[]> {
  const rows = await ctx.db
    .query("share_grants")
    .withIndex("by_resource", (q) =>
      q
        .eq("domain", resource.domain)
        .eq("resourceType", resource.resourceType)
        .eq("resourceId", resource.resourceId),
    )
    .take(MAX_GRANTS);
  warnIfTruncated({
    limit: MAX_GRANTS,
    rowsLength: rows.length,
    event: "grants_forResource_truncated",
    context: {
      domain: resource.domain,
      resourceType: resource.resourceType,
      resourceId: resource.resourceId,
    },
  });
  return rows;
}

/** The grant matching (owner, grantee, resource) if it exists. */
export async function findGrant(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
  resource: ShareResource,
): Promise<Doc<"share_grants"> | null> {
  const rows = await ctx.db
    .query("share_grants")
    .withIndex("by_owner_resource", (q) =>
      q
        .eq("ownerId", ownerId)
        .eq("domain", resource.domain)
        .eq("resourceType", resource.resourceType)
        .eq("resourceId", resource.resourceId),
    )
    .take(MAX_GRANTS);
  warnIfTruncated({
    limit: MAX_GRANTS,
    rowsLength: rows.length,
    event: "grants_find_truncated",
    context: { ownerId, resourceId: resource.resourceId },
  });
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
