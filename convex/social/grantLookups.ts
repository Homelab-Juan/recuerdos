import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import type {
    AccessResolutionRequest,
    BilateralResolvedGrant,
    GroupResolvedGrant,
} from "../shared/social";
import { isActiveGroupMembership } from "../shared/social";

const LOOKUP_LIMIT = 100;

function matchesRoot(
  left: { domainId: string; entityType: string; entityId: string },
  right: { domainId: string; entityType: string; entityId: string },
): boolean {
  return (
    left.domainId === right.domainId &&
    left.entityType === right.entityType &&
    left.entityId === right.entityId
  );
}

function matchesGroupGrantScope(
  grant: Doc<"social_group_grants">,
  root: AccessResolutionRequest["root"],
): boolean {
  if (grant.scope.type === "domain") {
    return grant.scope.domainId === root.domainId;
  }

  return matchesRoot(grant.scope.root, root);
}

function toBilateralResolvedGrant(
  grant: Doc<"social_share_grants">,
): BilateralResolvedGrant {
  return {
    kind: "bilateral",
    grantTable: "social_share_grants",
    grantId: grant._id,
    ownerId: grant.ownerId,
    granterId: grant.granterId,
    granteeId: grant.granteeId,
    root: grant.root,
    isActive: grant.isActive,
    grantedAt: grant.grantedAt,
    revokedAt: grant.revokedAt,
  };
}

function toGroupResolvedGrant(
  grant: Doc<"social_group_grants">,
  root: AccessResolutionRequest["root"],
): GroupResolvedGrant {
  return {
    kind: "group",
    grantTable: "social_group_grants",
    grantId: grant._id,
    ownerId: grant.ownerId,
    granterId: grant.granterId,
    groupId: grant.groupId,
    root,
    scope: grant.scope,
    capabilities: grant.capabilities,
    isActive: grant.isActive,
    grantedAt: grant.grantedAt,
    revokedAt: grant.revokedAt,
  };
}

async function loadAcceptedMemberships(
  ctx: QueryCtx,
  requesterId: Id<"users">,
): Promise<Doc<"social_group_members">[]> {
  return await ctx.db
    .query("social_group_members")
    .withIndex("by_user_status", (q: any) =>
      q.eq("userId", requesterId).eq("status", "accepted"),
    )
    .take(LOOKUP_LIMIT);
}

export async function isGroupMember(
  ctx: QueryCtx,
  groupId: Id<"social_groups">,
  requesterId: Id<"users">,
): Promise<boolean> {
  const memberships = await ctx.db
    .query("social_group_members")
    .withIndex("by_group_user", (q: any) => q.eq("groupId", groupId).eq("userId", requesterId))
    .take(LOOKUP_LIMIT);

  if (memberships.length > 1) {
    throw new Error("Duplicate group membership row detected");
  }

  return memberships[0]?.status === "accepted";
}

export async function findBilateralGrants(
  ctx: QueryCtx,
  request: AccessResolutionRequest,
): Promise<readonly BilateralResolvedGrant[]> {
  // Try entity-level query first (more specific index)
  const entityGrants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q: any) =>
      q.eq("granteeId", request.requesterId)
        .eq("root.domainId", request.root.domainId)
        .eq("root.entityType", request.root.entityType)
        .eq("root.entityId", request.root.entityId),
    )
    .take(LOOKUP_LIMIT);

  if (entityGrants.length > 0) {
    return entityGrants
      .filter((grant) => grant.granterId === request.ownerId && matchesRoot(grant.root, request.root))
      .sort((left, right) => {
        if (left.grantedAt !== right.grantedAt) {
          return right.grantedAt - left.grantedAt;
        }

        return left._id < right._id ? -1 : left._id > right._id ? 1 : 0;
      })
      .map(toBilateralResolvedGrant);
  }

  // Fallback to domain-level query
  const domainGrants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q: any) =>
      q.eq("granterId", request.ownerId)
        .eq("granteeId", request.requesterId)
        .eq("root.domainId", request.root.domainId),
    )
    .take(LOOKUP_LIMIT);

  return domainGrants
    .filter((grant) => matchesRoot(grant.root, request.root))
    .sort((left, right) => {
      if (left.grantedAt !== right.grantedAt) {
        return right.grantedAt - left.grantedAt;
      }

      return left._id < right._id ? -1 : left._id > right._id ? 1 : 0;
    })
    .map(toBilateralResolvedGrant);
}

export async function findGroupGrants(
  ctx: QueryCtx,
  request: AccessResolutionRequest,
): Promise<readonly GroupResolvedGrant[]> {
  const memberships = await loadAcceptedMemberships(ctx, request.requesterId);

  if (memberships.length === 0) {
    return [];
  }

  // Create a set of groupIds for O(1) membership checks
  const groupIdSet = new Set(memberships.map((m) => m.groupId.toString()));

  // Instead of per-group queries (N+1 pattern), load grants and filter in-memory.
  // This trades a potentially larger result set for fewer database queries.
  // Load more grants to increase likelihood of finding matches across all user's groups.
  const allGrants = await ctx.db
    .query("social_group_grants")
    .order("desc")
    .take(LOOKUP_LIMIT * 10);

  const grantsById = new Map<string, GroupResolvedGrant>();

  for (const grant of allGrants) {
    // Only consider grants for groups user is a member of
    if (!groupIdSet.has(grant.groupId.toString())) {
      continue;
    }

    // Only consider grants matching the requested root scope
    if (!matchesGroupGrantScope(grant, request.root)) {
      continue;
    }

    const resolvedGrant = toGroupResolvedGrant(grant, request.root);
    const existing = grantsById.get(resolvedGrant.grantId);

    // Keep the most recent grant
    if (!existing || resolvedGrant.grantedAt > existing.grantedAt) {
      grantsById.set(resolvedGrant.grantId, resolvedGrant);
    }
  }

  return Array.from(grantsById.values()).sort((left, right) => {
    if (left.grantedAt !== right.grantedAt) {
      return right.grantedAt - left.grantedAt;
    }

    return left.grantId.localeCompare(right.grantId);
  });
}
