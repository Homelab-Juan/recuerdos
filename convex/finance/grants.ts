import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { bumpWatermark } from "../sync/watermark";
import { recordDeletion } from "../sync";
import {
    createGrant,
    deleteGrant,
    listGrantsByOwner,
    listGrantsForResource,
    type ShareResource,
} from "../shared/sharing/grants";
import { FINANCE_DOMAIN, type FinanceResourceType } from "./access";

// ── Finance share grants (public API) ─────────────────────────────────
//
// Users share their own finance resources (account / category / store /
// budget) with a friend. One-directional, idempotent, hard-delete revoke.

const financeResourceTypeValidator = v.union(
  v.literal("account"),
  v.literal("category"),
  v.literal("store"),
  v.literal("budget"),
);

export type FinanceGrantListItem = {
  grantId: Id<"share_grants">;
  ownerId: Id<"users">;
  granteeId: Id<"users">;
  resourceType: FinanceResourceType;
  resourceId: string;
  createdAt: number;
};

async function requireCurrentUser(
  ctx: QueryCtx | MutationCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new ConvexError({ code: "unauthenticated" });
  }
  return userId;
}

/**
 * Verify the current user owns the finance resource they're trying to
 * share/list. Returns the owning userId (always the current user here).
 */
async function assertOwnsResource(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  resourceType: FinanceResourceType,
  resourceId: string,
): Promise<void> {
  let ownerOfEntity: Id<"users"> | null = null;

  switch (resourceType) {
    case "account": {
      const doc = await ctx.db.get(resourceId as Id<"finance_accounts">);
      if (doc) {
        ownerOfEntity = doc.userId;
      }
      break;
    }
    case "category": {
      const doc = await ctx.db.get(resourceId as Id<"finance_categories">);
      if (doc) {
        ownerOfEntity = doc.userId;
      }
      break;
    }
    case "store": {
      const doc = await ctx.db.get(resourceId as Id<"finance_stores">);
      if (doc) {
        ownerOfEntity = doc.userId;
      }
      break;
    }
    case "budget": {
      const doc = await ctx.db.get(resourceId as Id<"finance_budgets">);
      if (doc) {
        ownerOfEntity = doc.userId;
      }
      break;
    }
  }

  if (!ownerOfEntity || ownerOfEntity !== ownerId) {
    throw new ConvexError({ code: "no_access" });
  }
}

function serializeGrant(grant: Doc<"share_grants">): FinanceGrantListItem {
  return {
    grantId: grant._id,
    ownerId: grant.ownerId,
    granteeId: grant.granteeId,
    resourceType: grant.resourceType as FinanceResourceType,
    resourceId: grant.resourceId,
    createdAt: grant.createdAt,
  };
}

/**
 * Look up every active grant on a finance resource and bump the watermark
 * of every grantee. Call this at the end of any mutation that mutates a
 * finance row that may be shared, so grantees are notified immediately.
 */
export async function bumpWatermarksForResource(
  ctx: QueryCtx | MutationCtx,
  resourceType: FinanceResourceType,
  resourceId: string,
): Promise<void> {
  const grants = await listGrantsForResource(ctx, {
    domain: FINANCE_DOMAIN,
    resourceType,
    resourceId,
  });
  const seen = new Set<string>();
  for (const grant of grants) {
    if (seen.has(grant.granteeId)) continue;
    seen.add(grant.granteeId);
    await bumpWatermark(ctx, grant.granteeId);
  }
}

export const createShareGrant = mutation({
  args: {
    granteeId: v.id("users"),
    resourceType: financeResourceTypeValidator,
    resourceId: v.string(),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    if (args.granteeId === ownerId) {
      throw new ConvexError({ code: "social_grant_self" });
    }

    await assertOwnsResource(ctx, ownerId, args.resourceType, args.resourceId);

    const resource: ShareResource = {
      domain: FINANCE_DOMAIN,
      resourceType: args.resourceType,
      resourceId: args.resourceId,
    };

    const grant = await createGrant(ctx, {
      ownerId,
      granteeId: args.granteeId,
      resource,
    });
    await bumpWatermark(ctx, ownerId);
    await bumpWatermark(ctx, args.granteeId);
    return grant;
  },
});

export const revokeShareGrant = mutation({
  args: { grantId: v.id("share_grants") },
  handler: async (ctx, args) => {
    const userId = await requireCurrentUser(ctx);
    const grant = await ctx.db.get(args.grantId);
    if (!grant) {
      return { revoked: false };
    }
    // Only the owner (or the grantee removing their own access) may revoke.
    if (grant.ownerId !== userId && grant.granteeId !== userId) {
      throw new ConvexError({ code: "no_access" });
    }
    await deleteGrant(ctx, args.grantId);
    // Emit a sync_deletions tombstone for both sides of the grant so every
    // device that synced the row can remove it locally.
    await recordDeletion(ctx, grant.ownerId, "share_grants", grant._id);
    await recordDeletion(ctx, grant.granteeId, "share_grants", grant._id);
    await bumpWatermark(ctx, grant.ownerId);
    await bumpWatermark(ctx, grant.granteeId);
    return { revoked: true };
  },
});

/** Grants on a specific resource owned by the current user (its grantees). */
export const listGrantsForEntity = query({
  args: {
    resourceType: financeResourceTypeValidator,
    resourceId: v.string(),
  },
  handler: async (ctx, args): Promise<FinanceGrantListItem[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const grants = await listGrantsForResource(ctx, {
      domain: FINANCE_DOMAIN,
      resourceType: args.resourceType,
      resourceId: args.resourceId,
    });

    return grants
      .filter((grant) => grant.ownerId === userId)
      .map(serializeGrant);
  },
});

/** All grants issued by the current user (finance domain). */
export const listMyGrants = query({
  args: {},
  handler: async (ctx): Promise<FinanceGrantListItem[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const grants = await listGrantsByOwner(ctx, userId);
    return grants
      .filter((grant) => grant.domain === FINANCE_DOMAIN)
      .map(serializeGrant);
  },
});
