import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import type { BilateralResolvedGrant } from "../shared/social";
import { loadOwnerGrantRows } from "../social/grants";
import {
    FINANCE_SHARE_DOMAIN_ID,
    flattenFinanceVisibleEntities,
    resolveFinanceVisibleEntities,
    type FinanceShareTraversalLookup,
} from "./shareTraversal";
import {
    createBudgetRootTraversalLookup,
    createCategoryTraversalLookup,
    createFinanceTraversalLookup,
    createStoreRootTraversalLookup,
} from "./sharedVisibility";

const MAX_FRIENDS = 200;

// ── Public types ────────────────────────────────────────────────────────

export type CascadeSource = {
  grantId: Id<"social_share_grants">;
  rootEntityType: string;
  rootEntityId: string;
  rootEntityName: string;
};

export type FriendVisibilityInfo = {
  friendUserId: Id<"users">;
  hasDirectGrant: boolean;
  directGrantId?: Id<"social_share_grants">;
  cascadeSources: CascadeSource[];
  effectiveAccess: boolean;
};

// ── Entity loaders ──────────────────────────────────────────────────────

async function loadEntity(
  ctx: QueryCtx,
  entityType: string,
  entityId: string,
): Promise<{ userId: Id<"users">; name?: string } | null> {
  if (entityType === "account") {
    const doc = await ctx.db.get(entityId as Id<"finance_accounts">);
    if (!doc || doc.isDeleted) return null;
    return { userId: doc.userId, name: doc.name };
  }
  if (entityType === "category") {
    const doc = await ctx.db.get(entityId as Id<"finance_categories">);
    if (!doc || doc.isDeleted) return null;
    return { userId: doc.userId, name: doc.name };
  }
  if (entityType === "store") {
    const doc = await ctx.db.get(entityId as Id<"finance_stores">);
    if (!doc || doc.isDeleted) return null;
    return { userId: doc.userId, name: doc.name };
  }
  if (entityType === "budget") {
    const doc = await ctx.db.get(entityId as Id<"finance_budgets">);
    if (!doc || doc.isDeleted) return null;
    return { userId: doc.userId, name: doc.name };
  }
  return null;
}

async function loadEntityName(
  ctx: QueryCtx,
  entityType: string,
  entityId: string,
): Promise<string | null> {
  const entity = await loadEntity(ctx, entityType, entityId);
  return entity?.name ?? null;
}

// ── Friend loader ───────────────────────────────────────────────────────

async function loadAllFriends(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Id<"users">[]> {
  const [asLow, asHigh] = await Promise.all([
    ctx.db
      .query("social_friends")
      .withIndex("by_userLow", (q: any) => q.eq("userLow", userId))
      .take(MAX_FRIENDS),
    ctx.db
      .query("social_friends")
      .withIndex("by_userHigh", (q: any) => q.eq("userHigh", userId))
      .take(MAX_FRIENDS),
  ]);

  const friendIds = new Set<Id<"users">>();
  for (const f of asLow) friendIds.add(f.userHigh);
  for (const f of asHigh) friendIds.add(f.userLow);
  return Array.from(friendIds);
}

// ── Cascade engine ─────────────────────────────────────────────────────

type CascadeCacheEntry = {
  reachable: Set<string>;
  sourceName: string;
};

function cacheKey(entityType: string, entityId: string): string {
  return `${FINANCE_SHARE_DOMAIN_ID}:${entityType}:${entityId}`;
}

function resultKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

async function createLookupForGrant(
  ctx: QueryCtx,
  grant: Doc<"social_share_grants">,
): Promise<FinanceShareTraversalLookup | null> {
  if (grant.root.entityType === "account") {
    const account = await ctx.db.get(
      grant.root.entityId as Id<"finance_accounts">,
    );
    if (!account || account.isDeleted) return null;
    return createFinanceTraversalLookup(ctx, account);
  }
  if (grant.root.entityType === "category") {
    const category = await ctx.db.get(
      grant.root.entityId as Id<"finance_categories">,
    );
    if (!category || category.isDeleted) return null;
    return createCategoryTraversalLookup(ctx, category);
  }
  if (grant.root.entityType === "store") {
    const store = await ctx.db.get(
      grant.root.entityId as Id<"finance_stores">,
    );
    if (!store || store.isDeleted) return null;
    return createStoreRootTraversalLookup(ctx, store);
  }
  if (grant.root.entityType === "budget") {
    const budget = await ctx.db.get(
      grant.root.entityId as Id<"finance_budgets">,
    );
    if (!budget || budget.isDeleted) return null;
    return createBudgetRootTraversalLookup(ctx, budget);
  }
  return null;
}

async function resolveCascade(
  ctx: QueryCtx,
  grant: Doc<"social_share_grants">,
  lookup: FinanceShareTraversalLookup,
): Promise<Set<string>> {
  const resolvedGrant: BilateralResolvedGrant = {
    grantId: grant._id,
    ownerId: grant.ownerId,
    granterId: grant.granterId,
    root: {
      domainId: grant.root.domainId,
      entityType: grant.root.entityType,
      entityId: grant.root.entityId,
    },
    isActive: grant.isActive,
    grantedAt: grant.grantedAt,
    granteeId: grant.granteeId,
    kind: "bilateral",
    grantTable: "social_share_grants",
  };

  const result = await resolveFinanceVisibleEntities(
    resolvedGrant,
    grant.granteeId,
    lookup,
  );
  const allRefs = flattenFinanceVisibleEntities(result);

  const reachable = new Set<string>();
  for (const ref of allRefs) {
    // Budget-root grants only cascade to budget-related entities
    // (the budget itself, budget rules, goals). Categories,
    // accounts, stores, and other finance entities should NOT be
    // independently visible via a budget grant — they belong to
    // accounts the grantee may not have access to.
    if (grant.root.entityType === "budget" && ref.entityType !== "budget") continue;
    reachable.add(resultKey(ref.entityType, ref.entityId));
  }
  return reachable;
}

// ── Query ───────────────────────────────────────────────────────────────

export const checkEntityEffectiveVisibility = query({
  args: {
    entityType: v.union(
      v.literal("account"),
      v.literal("category"),
      v.literal("store"),
      v.literal("budget"),
    ),
    entityId: v.string(),
  },
  handler: async (ctx, args): Promise<FriendVisibilityInfo[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError({ code: "unauthenticated" });

    const entity = await loadEntity(ctx, args.entityType, args.entityId);
    if (!entity || entity.userId !== userId) {
      throw new ConvexError({ code: "not_found" });
    }

    const friendIds = await loadAllFriends(ctx, userId);
    if (friendIds.length === 0) return [];

    const allGrants = await loadOwnerGrantRows(ctx, userId);
    const activeGrants = allGrants.filter(
      (g: Doc<"social_share_grants">) =>
        g.ownerId === userId &&
        g.granterId === userId &&
        g.isActive &&
        !g.revokedAt &&
        g.root.domainId === FINANCE_SHARE_DOMAIN_ID &&
        (g.root.entityType === "account" ||
          g.root.entityType === "category" ||
          g.root.entityType === "store" ||
          g.root.entityType === "budget"),
    );

    const friendMap = new Map<Id<"users">, FriendVisibilityInfo>();
    for (const friendUserId of friendIds) {
      friendMap.set(friendUserId, {
        friendUserId,
        hasDirectGrant: false,
        cascadeSources: [],
        effectiveAccess: false,
      });
    }

    const cascadeCache = new Map<string, CascadeCacheEntry>();

    for (const grant of activeGrants) {
      const info = friendMap.get(grant.granteeId);
      if (!info) continue;

      if (
        grant.root.entityType === args.entityType &&
        grant.root.entityId === args.entityId
      ) {
        info.hasDirectGrant = true;
        info.directGrantId = grant._id;
        info.effectiveAccess = true;
        continue;
      }

      const ck = cacheKey(grant.root.entityType, grant.root.entityId);
      let entry = cascadeCache.get(ck);

      if (!entry) {
        const lookup = await createLookupForGrant(ctx, grant);
        if (!lookup) continue;

        const sourceName =
          (await loadEntityName(
            ctx,
            grant.root.entityType,
            grant.root.entityId,
          )) ?? grant.root.entityType;

        const reachable = await resolveCascade(ctx, grant, lookup);
        entry = { reachable, sourceName };
        cascadeCache.set(ck, entry);
      }

      const targetKey = resultKey(args.entityType, args.entityId);
      if (entry.reachable.has(targetKey)) {
        info.cascadeSources.push({
          grantId: grant._id,
          rootEntityType: grant.root.entityType,
          rootEntityId: grant.root.entityId,
          rootEntityName: entry.sourceName,
        });
        info.effectiveAccess = true;
      }
    }

    const results = Array.from(friendMap.values());
    results.sort((a, b) => {
      if (a.effectiveAccess !== b.effectiveAccess) {
        return a.effectiveAccess ? -1 : 1;
      }
      return a.friendUserId < b.friendUserId ? -1 : 1;
    });

    return results;
  },
});
